# meta-os dashboard

Layer 3 of a [meta-os](https://github.com/meta-agentic/meta-os) Agentic OS: an
observability-first command center over your instance vault. **The vault is the
database** — no proprietary store. Everything here reads git-tracked markdown
front-matter and JSON artifacts from disk, and the one write path (headless skill runs)
lands results back into the vault exactly like a terminal session would.

Built prompt-first, not button-first: this is a cockpit for the operator, not a
click-to-run panel for delegation. See
[systems/interface-layer.md](https://github.com/meta-agentic/meta-os/blob/main/systems/interface-layer.md)
and
[systems/ontology.md](https://github.com/meta-agentic/meta-os/blob/main/systems/ontology.md)
in the framework repo for the full contract this app implements.

## What it shows

- **Flow** *(opt-in, `flow` config)*: vault × git × GitHub joined. Open pull requests you authored with review and check state; drift alarms with their evidence (branches that exist only on disk, PRs merged while their item is not DONE, items in review with no open PR, pushed branches with no PR, worktrees left on merged branches, uncommitted work older than `staleDays`); and every git worktree as a lane with its item, dirty/ahead/behind and PR state. Read-only and local-only; needs the `gh` CLI for the GitHub half and degrades without it.
- **Lanes** — active sprint flow per swarm lane: todo/wip/done as filled slots (not just
  counts), a sprint burn line, story points, blocked stories (derived from unfinished
  dependency edges in the mirror), and forecasts (velocity, median-baseline
  acceleration, Little's-Law ETA).
- **Sprint Table** — the active sprint of every project, or any sprint you choose, one row per
  story: space, id, title, status, lane, points, started and completed. The lane is the session
  that holds the claim, or held it last. Start dates and past holders come from the vault's git
  history; what is not on record is a dash.
- **Endeavours** *(optional per project)*: lasting goals above the epics. Each shows its
  milestones, the condition that proves each one, and how far the epics it needs have come,
  counted live. A project has them only when its `_backlog-meta.yaml` names their folder
  (`aspects: { roadmap: <folder> }`); each endeavour lists the epics and items it needs, so no
  item is edited. Local vault only.
- **Sprint Stats** — every sprint of every project since the beginning, one table per
  project: committed items and points (the snapshot taken at open), delivered items and
  points, velocity in points per week, and carry-over items and points. Delivered work is
  credited once, to the sprint that finishes it, and a sprint whose close record no longer
  matches its live work is flagged. Follows the global project filter.
- **Knowledge graph** — a live, pannable/zoomable view over
  [graphify](https://github.com/meta-agentic/meta-os/tree/main/skills/graphify) output.
  Type-stratified so rare categories (docs, decisions, spikes) aren't drowned out by
  code volume, with community drill-down, per-type hub lists, a mouse-hover fisheye
  effect, and ambient + real-event node sparks when the graph changes.
- **Memory** — the raw → wiki → output promotion pipeline as fill-slot gauges (capacity
  = 24h high-water mark), plus federated-vault context (navigation, not canon).
- **Automations** — the instance's automation table with cadence and last-run/outcome
  (read from a simple `runs.jsonl` append log), next-run per scheduled row, and a
  next-48h strip of upcoming runs derived from the cadence column.
- **Outputs** — the deliverables inbox: `memory/output/` plus recent wiki promotions,
  faceted by type and project, dated from the instance git history.
- **Engine usage** — tokens × model × project × day from the engine's local session
  logs (`claudeHome` config, default `~/.claude`). Local-only; no cost guessing.
- **Harness**: which gates guard each repo's PRs, from hand-authored declarations in your
  instance (`<instanceRoot>/harness/*.yaml`, or `harness.dir`; format in
  [`docs/harness.example.yaml`](docs/harness.example.yaml)). Read-only. The package ships no
  declarations of its own.
- **meta-cli engines** *(opt-in, `metaCli.enabled`)*: which engines
  [meta-cli](https://github.com/meta-agentic/meta-cli) can reach (`meta which`, plus an
  Ollama probe), each subscription plan as you declared it, and meta runs per provider over
  30 days. When enabled, Usage, Sprint Lanes and Skills also show where meta-cli can take
  load off Claude. Local-only.
- **Registry** — the project estate, linked out to each repo, with each project's
  delivery target (`output:` front-matter; blank = `memory/output/`).
- **Ontology lint** — front-matter in the instance validated against the framework's
  `ontology.yaml`; violations surface here instead of rotting silently.
- **Activity** — one event feed with source filters: instance commits, automation runs,
  and sprint open/close transitions from the backlog mirrors.

Every widget degrades visibly instead of guessing: a missing feed shows its reason, not
a zero.

What's next — unified event feed, scheduler forecast, output inbox, engine usage/cost,
and (last) the prompt console — is planned in [ROADMAP.md](ROADMAP.md).

## Setup

```bash
npm install
cp instance.config.example.json instance.config.json
```

Edit `instance.config.json`:

```json
{
  "instanceRoot": "/absolute/path/to/your/instance-vault",
  "frameworkRoot": "(optional) /absolute/path/to/meta-os — defaults to resolving the instance's systems/ symlink",
  "backlogs": [
    { "space": "example", "path": "/absolute/path/to/scrum/<space>/backlog.json" }
  ]
}
```

`instance.config.json` is gitignored — this repo stays generic and public-safe; your
instance data (paths, backlog locations) only ever exists locally.

```bash
npm run dev
```

Starts the API (`server/index.mjs`, default port `3777` — override with `API_PORT`) and
the Vite dev server (port `5173`, proxying `/api` to the API) together.

### Opening it from another machine

Both servers listen on every interface, so the dashboard opens from the LAN at
`http://<this-machine>:5173` or `http://<lan-ip>:5173`. Set `VITE_HOST=localhost` to
keep the web side loopback-only (the API's equivalent is `API_HOST=127.0.0.1`).

Vite answers only the host names it knows: an IP, this machine's own name and Tailscale
names (`*.ts.net`). Add others with `VITE_ALLOWED_HOSTS=name1,name2`.

Over Tailscale, `tailscale serve --bg 5173` publishes it to your tailnet only, with HTTPS,
at `https://<machine>.<tailnet>.ts.net`. Don't use `tailscale funnel` on the dev server:
it publishes to the whole internet, and in local mode the API serves your instance with
no sign-in unless `auth` is enabled in the config.

## Heartbeat automation

`scripts/heartbeat.mjs` is a standalone OS self-check: it runs the ontology linter, flags
stale unpromoted `raw/` notes, and catches shipped scheduled automations that have never
logged a run. Findings are filed as a `heartbeat` note to the instance's `memory/raw/`,
and the run itself is appended to `automations/runs.jsonl`.

Run it manually:

```bash
node scripts/heartbeat.mjs
```

Or schedule it (e.g. via `launchd` on macOS or `cron`) for a daily pulse — see the
`automations/_index.md` row it's designed to power.

## Architecture

```
server/
  index.mjs     — Express app, route wiring
  readers.mjs   — registry, automations, memory, activity, lanes (backlog mirrors)
  graph.mjs     — the graphify knowledge graph: enumerates graphify-out/graph.json sources
  graph/        — the dashboard's graph sources (local file under a root, GitHub file) and
                  the view query (filter, search, type-stratified cap); the model and the
                  readers come from @meta-agentic/graph-model
  lint.mjs      — ontology front-matter validation
src/
  App.jsx       — polls each feed, lays out the widget grid
  widgets/      — one component per card (Lanes, Graph, Memory, Automations, Registry,
                  Lint, Activity); the graph widgets draw through @meta-agentic/graph-react
scripts/
  heartbeat.mjs — the scheduled self-check (see above)
```

No database, no build-time coupling to any specific instance — everything is read fresh
from `instanceRoot` on each request (with a small in-memory cache for the potentially
large graphify graphs, invalidated on file mtime change).

## Graph packages

The graph drawing component, the canonical graph model and the graph query language live in [`meta-agentic/meta-graph`](https://github.com/meta-agentic/meta-graph) (MIT), published to npm as `@meta-agentic/graph-model`, `@meta-agentic/graph-react`, `@meta-agentic/graph-query` and the aggregator `@meta-agentic/meta-graph`. This dashboard depends on the first two; their design records (ADR-MOS-18, ADR-MOS-19) moved there with the code.
