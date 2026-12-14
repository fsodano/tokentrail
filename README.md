# TokenTrail

Local token observability for [OpenCode V2](https://opencode.ai/docs). Install it, run a session, and get the *"THAT'S where my tokens went"* moment — zero config, all local.

```jsonc
// opencode.json(c) — project or global (~/.config/opencode/opencode.json)
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["tokentrail"]
}
```

That's it. OpenCode loads the plugin (also auto-discovered from `.opencode/plugins/`), traces every session to `~/.tokentrail/traces.db` (SQLite), and serves a dark waterfall UI at **http://localhost:4319**.

## What you get

**Turn Waterfall** — every assistant step with its real token split (uncached input, cached input, output, reasoning), cost, finish reason, and time-to-first-token; tool calls nested under the step that issued them, with estimated output size.

**Tool Context Delta** — the metric plain tracers don't have. A tool output is not billed once: it sits in history and is re-billed as prompt input on every later step until a compaction rewrites history. TokenTrail multiplies each output by the steps it lingers:

```
shell: cat big.log  →  est 12,819 tokens × 5 later steps = 64,095 cumulative billed input tokens
```

**Top Context Polluters** — worst offenders ranked by cumulative billed tokens, with dollar estimates when the model's price is known.

**Three deterministic Token Smells** (no ML, all explainable):

| Smell | Rule |
| --- | --- |
| Context Bomb | one tool output adds > 8,000 estimated tokens |
| Thrash Loop | 3+ consecutive shell calls fail (or the same command repeats), incl. exit codes embedded in output |
| Cache Cliff | cached-input ratio drops by > 50% mid-session — something reshaped the prompt |

**Subagent visibility** — background sessions arrive with `parentID`; they nest under the parent session in the UI, so parallel worktree/subagent spend never hides.

**Closed loop (utopia, phase 2)** — live mid-session **nudges** (thrash / re-read / edit-loop thresholds inject a session instruction entry at the next step boundary, cleared at run end), **Context Blame** ("40% of the last N steps' input tokens trace back to shell (cat big.log)"), a **prompt-mutation timeline** correlated with Cache Cliffs, an **across-sessions** dashboard (recurring-trap clusters, model routing that separates price from context, smell heatmap), and a **git ROI seed** (working-tree snapshot at run end).

**Wasted Burn** — spend on steps a [revert](https://opencode.ai/docs) later rolled back is summed separately (revert committed → every step after that point was undone).

**Day-1 loop closure: `/tokentrail-fix` + `/tokentrail-apply`** — run `/tokentrail-fix` in any session (optionally `/tokentrail-fix 2` to pick smell #2). TokenTrail feeds the session's top smell back to the model and asks for exactly **3 lines of AGENTS.md patch**. `/tokentrail-apply` then extracts that bare patch reply and appends it to your project's `AGENTS.md` (explicit user command only). The UI's *patch AGENTS.md* button queues the same prompt from the browser. Note: if the model writes the rules into AGENTS.md itself during the apply turn, that also closes the loop — the extractor only appends when it finds a strict bare 3-line reply, so content is never written twice.

**Live mid-session nudges** (utopia pillar 3) — the plugin watches tool events live: 3 consecutive shell failures, 3 repeats of one command, 3 reads of one file, or 3 edits of one file each inject a nudge into the session as an instruction entry (announced to the model at the next step boundary), cleared at the end of the run. Every nudge is audited in the db and shown in the UI. Disable with `options.nudges: false`.

**Context Blame** (utopia pillar 1) — the UI attributes the last 9 steps' billed input to its origin ("40% of the last 7 steps' input tokens trace back to shell (cat big.log), first returned in Step 1"), and a prompt-mutation timeline (instructions/config/model/agent/MCP changes) lets Cache Cliff findings name the nearest mutation that likely broke caching.

**Across sessions** (utopia pillars 2+3, across-session half) — the dashboard tab clusters recurring token traps across sessions ("thrash loop around `sh failing.sh`, 7 sessions"), aggregates observed spend per agent+model, and renders a per-session smell heatmap. The routing table decomposes cost per step into **context per step** and **price per token**, and gives each its own note, because a pairing that sends more context at the same price is not a pricing problem: "price per token is 3.1x this agent's cheapest paid tier" means the model is the expensive part, "cost here is driven by context (247,728 tokens per step against 108,178 typical), not by price" means the context is. Rows are grouped by the session's latest turn's agent and model.

**Metrics** — the third tab shows one project's measures over time. A **granularity** control picks what one dot on each chart stands for: one session, one UTC day, or one UTC week. The charts are total cost, turn tokens, the cached-input ratio, the three smell counts, the top-origin share of billed input, the nudge count, reverted burn, and — as tables — the recurring-trap frequency and the per-turn spend share by agent/model pair. The x-axis is **first observed activity**, the moment TokenTrail first stored the session, never a verified session start. A **rule marker** records the time you say project guidance took effect; it is your declaration, not a verified change, and the before/after card it produces is labelled *descriptive only*. An unavailable measure is drawn as unavailable, never as zero: a session with no turns, nudges that were disabled, and a project with no revert rows all say so.

**`npx tokentrail`** — offline dark viewer for `~/.tokentrail/traces.db` when OpenCode isn't running.

## Canonical URLs

Every session, project and view has a link you can open, copy or share. The dashboard is one document that reads the path, so a link always lands on exactly that thing:

| URL | Shows |
| --- | --- |
| `http://localhost:4319/` | the newest session (the path rewrites itself to that session's link) |
| `http://localhost:4319/session/<sessionID>` | one session: waterfall, smells, polluters, blame, per-step token composition |
| `http://localhost:4319/project/<projectKey>` | one project: its spend and its sessions |
| `http://localhost:4319/overview` | the across-sessions dashboard |
| `http://localhost:4319/metrics` | the metrics view: one project's measures over time, per session, per day or per week |

A project is the working directory a session ran in. Its key is the directory's last segment plus a short digest of the full path (`tokentrail-2572ab73`), so it stays readable and two projects with the same name stay apart. The key is stable across restarts.

The JSON API hands out the same links, so a client never has to know the path shapes:

```jsonc
// GET /api/sessions
{
  "server": { "version": "2.4.5", "port": 4319, "dbPath": "…", "baseUrl": "http://localhost:4319" },
  "sessions": [
    {
      "sessionID": "ses_…",
      "path": "/session/ses_…",
      "url": "http://localhost:4319/session/ses_…",
      "project": {
        "key": "tokentrail-2572ab73",
        "name": "tokentrail",
        "directory": "/Users/me/work/tokentrail",
        "path": "/project/tokentrail-2572ab73",
        "url": "http://localhost:4319/project/tokentrail-2572ab73"
      }
      // … the usual session fields
    }
  ]
}
```

`GET /api/sessions/<sessionID>` returns the session's own `path`/`url` and its project link; `GET /api/overview` returns the overview's `url` and a link per row; `GET /api/projects` lists every project with its sessions, spend and link.

`GET /api/metrics?directory=<raw project directory>&granularity=session|day|week` returns one project's measures over time. The directory is the raw `sessions.directory` value, not the project's key. `session` (the default) returns one point per stored session; `day` and `week` return one point per UTC day or UTC week, grouped from the complete snapshots. `POST /api/metrics/markers` records a rule marker for a directory and answers `201`.



## Options

```jsonc
{
  "plugins": [
    {
      "package": "tokentrail",
      "options": {
        "port": 4319,             // UI port
        "dbPath": "~/.tokentrail/traces.db",
        "nudges": true,           // live mid-session nudges (false disables)
        "enabled": true           // false: this load does nothing at all
      }
    }
  ]
}
```

**Enable globally** — put the `plugins` entry in `~/.config/opencode/opencode.json` and every project is traced with the default db (`~/.tokentrail/traces.db`, created on first use). Project `opencode.json` plugin entries merge over the global one, so a project can still pick its own `dbPath` or `port`.

**Opt a project out** — either set `"enabled": false` in that project's plugin options, or drop a `.tokentrail-disable` marker file in the project root (no config edit needed): the plugin then stays a no-op there — no db, no server, no nudges.

When two projects load the plugin, the first instance holds the port; every instance still writes to the same SQLite file (WAL), so the UI at :4319 shows all of them. A plugin reload closes its UI server before the repository, so the fresh instance can take the port — if you upgrade from a version that predates this, restart the service once (`opencode service restart`) to clear a stale instance.

## OpenChamber companion

[openchamber-tokentrail-extension](https://github.com/fsodano/openchamber-tokentrail-extension) is a read-only OpenChamber extension for this server: a rail side panel (server live/down, version, port, db path, this project's spend + smells, current session's spend + smells, an *Open dashboard* button that opens `http://localhost:4319` in OpenChamber's browser panel) and a host-drawn Work Status section ("TokenTrail") with a live dot, a dashboard chip, spend, and the top smell or recurring trap. It talks to this server's HTTP API through its own local service — no MCP involved. Install it in OpenChamber's Settings → Extensions.

The extension links straight to the dashboard's [canonical URLs](#canonical-urls): the current session's title and every recent session open that session's page, *Open project* opens the project's page, and the Work Status chips point at the dashboard, the open session and the project.

## Privacy

Everything is local: events from the OpenCode server, a SQLite file in your home directory, and a localhost-only HTTP server (127.0.0.1). No cloud, no auth, no telemetry.

## Architecture (clean architecture)

```
src/
  domain/           entities (trace, smells, delta) + pure rules — no runtime imports
  application/      use cases (AnalyzeSession, ListSessions, BuildAgentsPatch) + ports
                    (TraceRepository, PriceProvider, SessionPrompter)
  infrastructure/   adapters: SQLite repository (bun:sqlite | node:sqlite — zero native deps),
                    OpenCode V2 event ingestion, HTTP server, command, pricing
  presentation/     JSON controllers + the embedded UI page
  composition/      the one place that wires adapters to ports
```

Dependencies point inward only. See [ARCHITECTURE.md](ARCHITECTURE.md) for the layer contract and how to add another agent runtime.

## Extending to other agents

The core only speaks trace entities (`src/domain/entities/trace.ts`). A new runtime needs one ingestion adapter that implements `TraceRepository` writes and an entry that registers the use cases — the smells, delta math, UI, and patch loop are runtime-agnostic. The OpenCode V2 adapter (`src/infrastructure/opencode/ingestion.ts`) is the reference.

## Roadmap

- Cross-session heatmap + git ROI on top of the same store
- Mid-session nudges (the plugin already sits on the `session.hook` surface)
- Auto-drafted Skills, routing suggestions per subagent task
- CI regression gates (the `npx tokentrail` viewer + db are the seed)

## Development

```sh
bun install
bun test          # 72 tests
bunx tsc --noEmit # strict typecheck
```
