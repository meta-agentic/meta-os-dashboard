// meta-os dashboard API — reads instance data from disk or GitHub (read-only).
// Configure via instance.config.json (local) or github.config.json (deployed API).
import express from 'express'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as read from './readers.mjs'
import { graphSources, graphView } from './graph.mjs'
import { lint } from './lint.mjs'
import { packs } from './packs.mjs'
import { harness, harnessDir } from './harness.mjs'
import { usage } from './usage.mjs'
import { engines } from './engines.mjs'
import * as files from './files.mjs'
import * as boards from './boards.mjs'
import { reports } from './reports.mjs'
import { items, itemDetail } from './items.mjs'
import { sprintItems } from './sprint-items.mjs'
import { endeavours } from './endeavours.mjs'
import * as adrReg from './adrs.mjs'
import { openDecisions } from './decisions.mjs'
import * as ghAdrs from './github-adrs.mjs'
import { createFlow } from './flow.mjs'
import { createGithubContext } from './github.mjs'
import * as gh from './github-readers.mjs'
import * as ghGraph from './github-graph.mjs'
import * as ghFiles from './github-files.mjs'
import { createAuthMiddleware } from './auth.mjs'
import { createStream } from './stream.mjs'
import { computeSourceHash } from '../scripts/source-hash.mjs'

const pkg = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'))
// Computed once at boot, not per-request — the server's own source doesn't change under
// it while it's running, so re-hashing on every /api/version call would be pure waste.
const sourceHash = await computeSourceHash()
const startedAt = new Date().toISOString()

const defaultConfig = new URL('../instance.config.json', import.meta.url).pathname
const configPath = process.env.META_OS_CONFIG ?? defaultConfig
let config
try {
  if (process.env.META_OS_CONFIG_JSON) {
    config = JSON.parse(process.env.META_OS_CONFIG_JSON)
  } else {
    config = JSON.parse(await fs.readFile(configPath, 'utf8'))
  }
} catch (e) {
  console.error(
    process.env.META_OS_CONFIG_JSON
      ? `Config load failed (META_OS_CONFIG_JSON): ${e.message}`
      : `Config load failed — set Fly secret META_OS_CONFIG_JSON (or META_OS_CONFIG file path). Tried: ${configPath}`,
  )
  process.exit(1)
}

const isGithub = config.source === 'github'
let ghCtx = null
let instanceRoot, frameworkRoot, fileRoots, dataDir

// MOS-51 — three-level config. This file is the DEPLOYMENT level (bootstrap pointer,
// auth, corsOrigins, dataDir, claudeHome). Estate knowledge (`vars`, `backlogs`,
// `memory`) belongs to the INSTANCE, in `meta-os.config.json` at the instance root,
// so a skill or script can read the estate with this dashboard uninstalled.
//
// Precedence: estate supplies defaults, deployment overrides — a laptop with a
// different checkout layout overrides paths without touching estate config.
// Back-compat: if the instance has no meta-os.config.json, nothing changes and an
// existing all-in-one instance.config.json keeps working untouched.
const ESTATE_KEYS = ['vars', 'backlogs', 'memory', 'metaCli', 'harness', 'flow']

function mergeEstate(estate, deployment) {
  if (!estate) return deployment
  const merged = { ...deployment }
  // vars is a flat map of prefixes: union them, deployment wins per key.
  merged.vars = { ...(estate.vars ?? {}), ...(deployment.vars ?? {}) }
  // backlogs/memory are whole units — a deployment that declares one replaces it
  // outright rather than half-merging two topologies into something neither side wrote.
  for (const k of ESTATE_KEYS) {
    if (k === 'vars') continue
    if (deployment[k] === undefined && estate[k] !== undefined) merged[k] = estate[k]
  }
  return merged
}

async function loadEstateConfig() {
  try {
    if (isGithub) {
      // Deployed: read it from the instance repo through the existing GitHub reader.
      return await ghCtx.instance.readJson('meta-os.config.json')
    }
    // Local: resolve instanceRoot with the deployment's own vars first — it is the
    // pointer that tells us where the instance is, so it cannot depend on estate vars.
    const root = read.expandVars(config.instanceRoot, config.vars ?? {})
    if (!root) return null
    return JSON.parse(await fs.readFile(path.join(root, 'meta-os.config.json'), 'utf8'))
  } catch (e) {
    // Absent is the normal back-compat case, not an error. Anything else is worth
    // saying out loud — a malformed estate config silently ignored is how a dashboard
    // ends up reporting a stale topology with no indication why.
    if (e?.code !== 'ENOENT' && e?.status !== 404) {
      console.warn(`Estate config present but unusable, continuing without it: ${e.message}`)
    }
    return null
  }
}

if (isGithub) {
  ghCtx = createGithubContext(config)
  config = mergeEstate(await loadEstateConfig(), config)
  instanceRoot = `github:${ghCtx.instance.label()}`
  frameworkRoot = `github:${ghCtx.framework.label()}`
  fileRoots = null
} else {
  // Merge BEFORE expanding: the estate may contribute vars that estate paths use.
  config = mergeEstate(await loadEstateConfig(), config)
  config = read.expandVars(config, config.vars ?? {})
  instanceRoot = config.instanceRoot
  frameworkRoot =
    config.frameworkRoot ?? path.dirname(await fs.realpath(path.join(instanceRoot, 'systems')))
  // Configured memory roots are browsable/readable too, keyed by their label.
  // Without this the topology added in 36c0fde could COUNT a root's notes but
  // never open one: /api/file resolved every path under instanceRoot, so a
  // root living outside the instance reported a full note count and zero
  // readable files.
  // Labels are namespaced after the built-ins, so a root cannot shadow them.
  fileRoots = {
    instance: instanceRoot,
    framework: frameworkRoot,
    ...Object.fromEntries(
      (config.memory?.roots ?? [])
        .filter((r) => r.label && r.path && !['instance', 'framework'].includes(r.label))
        .map((r) => [r.label, r.path]),
    ),
  }
}

dataDir = config.dataDir ?? new URL('../.data', import.meta.url).pathname

const app = express()
app.use(express.json({ limit: '4mb' }))

// CORS for GitHub Pages frontend → hosted API (token stays server-side).
const corsOrigins = (process.env.CORS_ORIGINS ?? config.corsOrigins ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
if (corsOrigins.length) {
  app.use((req, res, next) => {
    const origin = req.headers.origin
    if (origin && corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204)
    next()
  })
}

const api = (fn) => async (req, res) => res.json(await fn(req))
const guard = (fn) => async (req, res) => {
  try { res.json(await fn(req)) } catch (e) { res.status(e.status ?? 500).json({ error: e.message }) }
}

app.get('/api/auth/config', api(async () => {
  const auth = config.auth ?? { enabled: false }
  return { enabled: false, enforce: false, ...auth }
}))

app.use(createAuthMiddleware(config))

app.get('/api/health', api(async () => ({
  ok: true,
  source: isGithub ? 'github' : 'local',
  instance: isGithub ? ghCtx.instance.label() : path.basename(instanceRoot),
})))

// MOS-146: detailed version/identity, so a dev-time launcher (or the frontend itself) can
// tell whether THIS running process reflects the current server/ source before deciding
// to reuse it, relocate around it, or warn that they've drifted apart.
app.get('/api/version', api(async () => ({
  pkgVersion: pkg.version,
  sourceHash,
  node: process.version,
  pid: process.pid,
  startedAt,
})))

if (isGithub) {
  app.get('/api/meta', api(() => gh.meta(ghCtx)))
  app.get('/api/browse', guard((req) => ghFiles.browse(ghCtx, req.query.root || 'instance', req.query.path || '')))
  app.get('/api/file', guard((req) => ghFiles.readFile(ghCtx, req.query.root || 'instance', req.query.path || '')))
  app.get('/api/reveal', guard(() => ghFiles.reveal()))
  app.get('/api/ontology', api(() => gh.ontology(ghCtx)))
  app.get('/api/registry', api(() => gh.registry(ghCtx, config.vars ?? {})))
  app.get('/api/automations', api(() => gh.automations(ghCtx)))
  app.get('/api/memory', api(() => gh.memory(ghCtx, config.memory ?? null, config.vars ?? {}, ghCtx.backlogs ?? [])))
  app.get('/api/activity', api(() => gh.activity(ghCtx)))
  app.get('/api/lanes', api(() => gh.lanes(ghCtx)))
  app.get('/api/sprint-items', guard((req) => gh.sprintItems(ghCtx, String(req.query.sprint ?? ''))))
  app.get('/api/items', api((req) => gh.items(ghCtx, String(req.query.space ?? ''))))
  app.get('/api/item', api((req) => gh.itemDetail(ghCtx, String(req.query.space ?? ''), String(req.query.id ?? ''))))
  // ADR register: on demand like /api/items, not a polled feed. GET only — read-only.
  app.get('/api/decisions', api(async () => ({ available: false, reason: 'the decision register is read from a local vault only' })))
  app.get('/api/endeavours', api(async () => ({ available: false, reason: 'endeavours are read from a local vault only' })))
  app.get('/api/adrs', guard(() => ghAdrs.adrs(ghCtx)))
  app.get('/api/adr', guard((req) => ghAdrs.adrDetail(ghCtx, String(req.query.space ?? ''), String(req.query.id ?? ''))))
  app.get('/api/report', api(() => gh.reports(ghCtx)))
  app.get('/api/events', api(() => gh.events(ghCtx)))
  app.get('/api/outputs', api(() => gh.outputs(ghCtx)))
  app.get('/api/usage', api(() => gh.usage()))
  app.get('/api/lint', api(() => gh.lint(ghCtx)))
  // No GitHub twin: mount state is a property of the machine running the skills,
  // which a remote tree cannot observe. Degrade with the reason instead of 404.
  app.get('/api/packs', api(async () => ({ available: false, reason: 'mount state is local-only — not observable from a GitHub source' })))
  // Same reason: which engine CLIs are installed is a property of the machine.
  app.get('/api/engines', api(async () => ({ available: false, reason: 'meta-cli engines are local-only — not observable from a GitHub source' })))
  // Declarations are instance files; the GitHub reader does not fetch them (yet), so say so.
  app.get('/api/harness', api(async () => ({ available: false, reason: 'harness declarations are read from a local instance only' })))
  // Worktrees, local branches and uncommitted files are properties of the machine.
  app.get('/api/flow', api(async () => ({ available: false, reason: 'flow reads local git worktrees — not observable from a GitHub source' })))
  app.get('/api/graphs', api(() => ghGraph.graphSources(ghCtx)))
  app.get('/api/graph', api(async (req) => {
    const { name, ...opts } = req.query
    const view = await ghGraph.graphView(ghCtx, name, opts)
    return { name: name || ghCtx.instance.repo, ...view }
  }))
} else {
  app.get('/api/meta', api(async () => ({
    instance: path.basename(instanceRoot), instanceRoot, frameworkRoot, vars: config.vars ?? {},
    roots: Object.keys(fileRoots), source: 'local',
  })))
  app.get('/api/browse', guard((req) => files.browse(fileRoots, req.query.root || 'instance', req.query.path || '')))
  app.get('/api/file', guard((req) => files.readFile(fileRoots, req.query.root || 'instance', req.query.path || '', req.query.mode)))
  app.get('/api/reveal', guard((req) => files.reveal(fileRoots, req.query.root || 'instance', req.query.path || '')))
  app.get('/api/ontology', api(() => read.ontology(frameworkRoot)))
  app.get('/api/registry', api(() => read.registry(instanceRoot, config.vars ?? {})))
  app.get('/api/automations', api(() => read.automations(instanceRoot)))
  app.get('/api/memory', api(() => read.memory(instanceRoot, config.memory ?? null, config.vars ?? {}, config.backlogs ?? [])))
  app.get('/api/activity', api(() => read.activity(instanceRoot)))
  app.get('/api/lanes', api(() => read.lanes(config.backlogs)))
  // On-demand, not part of the client's polled feed set: the list is the whole space.
  app.get('/api/sprint-items', guard((req) => sprintItems(config.backlogs, String(req.query.sprint ?? ''))))
  app.get('/api/items', api((req) => items(config.backlogs, String(req.query.space ?? ''))))
  app.get('/api/item', api((req) => itemDetail(config.backlogs, String(req.query.space ?? ''), String(req.query.id ?? ''))))
  // ADR register: on demand like /api/items, not a polled feed. GET only — read-only.
  app.get('/api/decisions', guard(() => openDecisions(config.backlogs)))
  app.get('/api/endeavours', api(() => endeavours(config.backlogs)))
  app.get('/api/adrs', guard(() => adrReg.adrs(config.backlogs)))
  app.get('/api/adr', guard((req) => adrReg.adrDetail(config.backlogs, fileRoots, String(req.query.space ?? ''), String(req.query.id ?? ''))))
  app.get('/api/report', api(() => reports(config.backlogs)))
  app.get('/api/events', api(() => read.events(instanceRoot, config.backlogs)))
  // Live delta stream over the same normalized timeline (local source only — SSE relies
  // on fs.watch, which has no remote-GitHub equivalent). Guarded by the auth middleware
  // above, same as every other /api/* read. Not wrapped in api()/guard(): it owns res.
  app.get('/api/stream', createStream(instanceRoot, config.backlogs))
  app.get('/api/outputs', api(() => read.outputs(instanceRoot)))
  app.get('/api/usage', api(async () => {
    const reg = await read.registry(instanceRoot, config.vars ?? {})
    return usage(config.claudeHome, reg.projects ?? [])
  }))
  app.get('/api/lint', api(() => lint(instanceRoot, frameworkRoot)))
  app.get('/api/packs', api(() => packs(instanceRoot, frameworkRoot, config.claudeHome)))
  // Opt-in (metaCli.enabled). guard(), not api(): every feed shares one Promise.all on
  // the client, so this must answer with an error body rather than drop the request.
  app.get('/api/engines', guard(() => engines(config.metaCli, config.claudeHome, instanceRoot)))
  // Instance data: <instanceRoot>/harness/*.yaml, or harness.dir. Nothing is bundled.
  app.get('/api/harness', guard(() => harness(harnessDir(config, instanceRoot))))
  // vault × git × GitHub (flow.* in the config). Fetched on demand by the Flow widget,
  // not in the polled feed set: a cold scan runs git across every repository.
  const flowView = createFlow({ flow: config.flow, backlogs: config.backlogs, instanceRoot })
  app.get('/api/flow', guard(() => flowView()))
  app.get('/api/graphs', api(async () => {
    const reg = await read.registry(instanceRoot, config.vars ?? {})
    return graphSources(instanceRoot, reg.projects ?? [])
  }))
  app.get('/api/graph', api(async (req) => {
    const { name, ...opts } = req.query
    const reg = await read.registry(instanceRoot, config.vars ?? {})
    const { sources } = await graphSources(instanceRoot, reg.projects ?? [])
    const src = sources.find((s) => s.name === name) ?? sources[0]
    if (!src) return { available: false, reason: 'no graphs found' }
    return { name: src.name, ...(await graphView(src, opts)) }
  }))
}

app.get('/api/boards', guard((req) => boards.loadBoards(dataDir, req.query.user).then((doc) => ({ doc }))))
app.put('/api/boards', guard((req) => boards.saveBoards(dataDir, req.query.user, req.body)))

const port = Number(process.env.API_PORT ?? process.env.PORT ?? 3777)
const host = process.env.API_HOST ?? '0.0.0.0'
app.listen(port, host, () => {
  console.log(`meta-os dashboard api → http://${host}:${port} (${isGithub ? `github: ${ghCtx.instance.label()} + ${ghCtx.vault.label()}` : `instance: ${instanceRoot}`})`)
})