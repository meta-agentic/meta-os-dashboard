// When an item was started and who last held it, read from the vault's git history.
//
// The front-matter records the day an item was completed, but not the day it was started,
// and the backlog tool takes a claim off an item once it is done. Both facts are in git:
//
//   · STARTED: an item file lives in the tier of its status, and `wiki/` is the tier of
//     started work. The first commit that put `wiki/<ID>.md` there is the start. An item
//     that went straight to done never entered the tier and has no start: null, no guess.
//     A commit that adds BULK files or more is an import, not that many starts at once.
//   · HOLDER: the name in the last `claimedBy` block ever written on the item.
//
// The parsers are pure. Reading is cached per vault commit, so polling costs one rev-parse.
import { execFile } from 'node:child_process'
import path from 'node:path'

export const BULK = 20
const idOf = (file) => /([A-Z][A-Za-z0-9]*-(?:[A-Za-z0-9]+-)*\d+)\.md$/.exec(file)?.[1] ?? null

// `git log --no-renames --diff-filter=A --name-only --format=@%cI -- wiki`, newest first.
export function parseStarts(text) {
  const commits = []
  for (const line of String(text).split('\n')) {
    if (line.startsWith('@')) commits.push({ at: line.slice(1).trim(), ids: [] })
    else if (commits.length && idOf(line.trim())) commits.at(-1).ids.push(idOf(line.trim()))
  }
  const starts = new Map()
  for (const c of commits) {
    if (c.ids.length >= BULK) continue
    for (const id of c.ids) starts.set(id, c.at) // newest first, so the oldest is written last
  }
  return starts
}

// `git log -p -U0 --no-renames -G^claimedBy: -- raw wiki output`, newest first.
export function parseHolders(text) {
  const holders = new Map()
  let id = null
  let open = false
  for (const line of String(text).split('\n')) {
    if (line.startsWith('+++ ')) { id = idOf(line.trim()); open = false; continue }
    if (/^\+claimedBy:\s*$/.test(line)) { open = true; continue }
    if (!open) continue
    const name = /^\+\s+name:\s*['"]?([A-Za-z0-9][A-Za-z0-9._-]{0,63})['"]?\s*$/.exec(line)?.[1]
    if (name && id && !holders.has(id)) holders.set(id, name)
    if (name || !/^\+\s/.test(line)) open = false
  }
  return holders
}

function git(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd, timeout: 30_000, maxBuffer: 256 << 20,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))))
  })
}

const NONE = Object.freeze({ available: false, starts: new Map(), holders: new Map() })
const cache = new Map() // space directory → { head, result: Promise }

// { available, starts, holders } for one space directory. A vault that is not a git
// repository, or a git that fails, gives empty maps: the table then shows dashes.
export async function itemHistory(spaceDir, run = git) {
  const dir = path.resolve(spaceDir)
  try {
    const head = (await run(dir, ['rev-parse', 'HEAD'])).trim()
    const hit = cache.get(dir)
    if (hit?.head === head) return await hit.result
    const result = Promise.all([
      run(dir, ['log', '--no-renames', '--diff-filter=A', '--name-only', '--format=@%cI', '--', 'wiki']),
      run(dir, ['log', '-p', '-U0', '--no-ext-diff', '--no-color', '--no-renames', '--format=@%cI', '-G^claimedBy:', '--', 'raw', 'wiki', 'output']),
    ]).then(([a, b]) => ({ available: true, starts: parseStarts(a), holders: parseHolders(b) }))
    cache.set(dir, { head, result })
    return await result
  } catch {
    cache.delete(dir)
    return NONE
  }
}
