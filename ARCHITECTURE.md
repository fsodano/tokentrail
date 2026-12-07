# Architecture

TokenTrail follows clean architecture: dependencies point inward, toward the domain. Nothing in `domain/` imports from any outer layer; `application/` defines the ports that `infrastructure/` implements; `composition/` is the only place that knows every concrete adapter.

```
            ┌──────────────────────────────────────────────┐
            │  composition/container.ts                    │
            │  wires: repository ← ingestion ← event pump  │
            │         use cases ← controllers ← http       │
            │         command ← prompter ← opencode ctx    │
            └───────┬───────────────────────────┬──────────┘
                    │                           │
   ┌────────────────▼─────────┐   ┌─────────────▼────────────────────┐
   │ presentation             │   │ infrastructure (adapters)        │
   │  controllers (JSON API)  │   │  db/sqlite-trace-repository.ts   │
   │  pages/ui.ts (dark UI)   │   │  http/server.ts (node:http)      │
   └────────────────┬─────────┘   │  opencode/ingestion.ts (V2 events)│
                    │             │  opencode/price-provider.ts      │
   ┌────────────────▼─────────┐   │  opencode/session-prompter.ts    │
   │ application              │   │  opencode/command.ts             │
   │  use-cases/              │   └─────────────┬────────────────────┘
   │   AnalyzeSession         │                 │ implements ports
   │   ListSessions           │                 │
   │   BuildAgentsPatch       │   ports/        │
   │   (orchestration only)   │   TraceRepository (read+write)    │
   └────────────────┬─────────┘   PriceProvider                    │
                    │             SessionPrompter                  │
   ┌────────────────▼─────────┐                                   │
   │ domain                   │◄──────────────────────────────────┘
   │  entities/  trace, smell, delta
   │  rules/     delta math, the 3 smells, estimation
   └──────────────────────────┘
```

## Layer contract

| Layer | May import | Must not |
| --- | --- | --- |
| `domain` | nothing but domain | frameworks, storage, runtime types |
| `application` | domain | OpenCode, SQLite, HTTP |
| `presentation` | application use cases | storage details |
| `infrastructure` | application ports + domain | — (this is where runtime deps live) |
| `composition` | everything (wiring only) | — (no business logic) |

TypeScript is strict with `erasableSyntaxOnly`: no enums, no parameter properties — the same source runs under Bun (the OpenCode server) and under Node's native type stripping.

`presentation/links.ts` owns the canonical URL shapes (`/session/<id>`, `/project/<key>`, `/overview`). The dashboard page is a string of inline JavaScript and cannot import it, so the route table is injected into the page instead — the server, the page and the API clients therefore always agree on where a session lives.

## The data flow

1. `OpencodeV2Ingestion` subscribes to the server's public event stream (`session.step.*`, `session.tool.*`, `session.compaction.*`, …) and maps events onto `TraceRepository` writes. Ingestion never throws into the host; it is idempotent (upserts keyed by natural IDs) because durable events may redeliver.
2. `SqliteTraceRepository` persists to `~/.tokentrail/traces.db` (WAL, 127.0.0.1-only readers). Turns get a per-session arrival sequence so the delta math is deterministic.
3. `AnalyzeSessionUseCase` reads the trace, resolves the model's input price through `PriceProvider`, and runs the domain rules: `computeDelta` (Tool Context Delta) + the three smell rules + totals (including reverted spend from committed reverts).
4. Controllers expose it over JSON; the embedded page renders the waterfall, polluters, smells, and the patch button.
5. `BuildAgentsPatchUseCase` turns a smell into the 3-line AGENTS.md patch request; `SessionPrompter` (backed by `ctx.session.prompt`) queues it into the live session — the same path `/tokentrail-fix` uses.

## Adding another agent runtime

1. Add an ingestion adapter in `infrastructure/<runtime>/` that maps that runtime's telemetry onto the `TraceRepository` writes (the domain entities are the contract: `Session`, `Turn`, `ToolCall`, `Compaction`, `AuxUsage`, `Run`, `Revert`).
2. Add its entry point under `composition/` (a second container function if the runtime differs from OpenCode's).
3. Nothing else changes: smells, delta math, UI, and the patch loop consume only use cases.

The OpenCode V2 adapter is the reference implementation; a Claude Code or Gemini CLI adapter would do the same event-to-row mapping for their streams.

## Testing strategy

- `test/delta.test.ts` and `test/smells.test.ts` pin the domain rules (pure, no I/O).
- `test/store.test.ts` exercises the real SQLite repository (both runtimes: Bun uses `bun:sqlite` here; CI on Node uses `node:sqlite`) plus the use cases end to end with a fake price provider.
- Integration proof lives outside the unit suite: a real `opencode run` session with the plugin loaded locally, asserting rows in `traces.db`, the JSON API, and the `/tokentrail-fix` loop.
