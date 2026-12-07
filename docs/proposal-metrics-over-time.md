# 1. Direct answer up front

Yes. TokenTrail can diagnose sessions and compare recent sessions, but it does not retain a time series or record when a project rule took effect. It therefore cannot show whether a later metric changed after one of its existing capabilities or a rule changed.

Here, “utopia work” means three current capabilities: Context Blame (attributing recently billed input to earlier tool outputs), the across-session view (repeated problems, model routing, and a smell heatmap), and live nudges plus the project instruction patch loop. A “smell” is one deterministic finding, such as a large tool output, repeated shell behavior, or a cache cliff; a “trap” groups matching smell signatures across sessions. A “nudge” is a session instruction entry added after a live tool-use pattern. A “turn” is a stored assistant response with token usage; the UI calls turns steps. Turn-token volume sums input, cached input, output, reasoning, and cache-write usage when recorded; missing cache-write values are labeled, not treated as zero. A “cohort” is a group of sessions selected around a rule marker, the user's declared time a project instruction became effective. Under this proposal, a complete session has a recorded run-end signal, including idle; no run record or only a start signal means incomplete.

The first release should store one point per complete session, using the stored start timestamp labeled “first observed activity,” not a daily average. Chart total cost, turn-token volume, cached-input ratio (cached tokens divided by reported input plus cached tokens), and counts of oversized tool outputs, failed or repeated shell commands, and sharp cache drops. Show how many turns lack a cache-write value; do not treat missing values as zero. The full catalogue adds recent input concentration, nudge counts and recurrence, reverted-work cost, recurring-trap frequency, and spend by observed agent/model pair. Compare complete sessions before and after a rule marker, exclude sessions that cross it or have an unreliable start time, and show each mean with its eligible-session count. The comparison is descriptive, not causal. Do not label a model/agent pair as a tier or a repeated nudge trigger as success.

Concrete example: TokenTrail already flags unusually large tool outputs. A user changes project guidance to request smaller file excerpts, records a rule marker, and later compares the mean large-output findings for complete sessions before and after it. The output shows each cohort size and the raw session points; it does not prove that the rule caused any difference. Sample values in the API example below are illustrative.

# 2. What exists today

## The utopia scope and current telemetry

The README presents the utopia work as bold lead-ins, not Markdown section headings: “Closed loop (utopia, phase 2)” names Context Blame, the across-session view, and live nudges; “Day-1 loop closure” names `/tokentrail-fix` and `/tokentrail-apply`. The across-session view groups repeated smells, shows the session-level routing table, and draws a smell heatmap. These are current diagnostics, not a dated history. See [`README.md`](../README.md).

The SQLite `SCHEMA` in [`src/infrastructure/db/sqlite-trace-repository.ts`](../src/infrastructure/db/sqlite-trace-repository.ts) stores `sessions`, `event_seq`, `turns`, `tool_calls`, `compactions`, `aux_usage`, `runs`, `reverts`, `prompts`, `mutations`, `nudges`, and `vcs_snapshots`. It has no metrics snapshot or daily/weekly rollup table. The `TraceRepository` port in [`src/application/ports/trace-repository.ts`](../src/application/ports/trace-repository.ts) has no metrics methods.

`BuildOverviewUseCase.execute()` in [`src/application/use-cases/overview.ts`](../src/application/use-cases/overview.ts) reanalyzes up to `OVERVIEW_SESSION_LIMIT` (60) sessions for smells and trap clusters on each request. It slices `listSessions()` to that limit before anything else, so its routing table sees at most the same 60 sessions the smells and traps do. `listSessions()` in `SqliteTraceRepository` has `LIMIT 500` in [`src/infrastructure/db/sqlite-trace-repository.ts`](../src/infrastructure/db/sqlite-trace-repository.ts); `ListProjectsUseCase.execute()` in [`src/application/use-cases/list-projects.ts`](../src/application/use-cases/list-projects.ts) builds projects from that same capped result. Neither list is suitable for validating all known directories or backfilling all sessions.

`OverviewController.matches()` in [`src/presentation/controllers/overview-controller.ts`](../src/presentation/controllers/overview-controller.ts) serves `GET /api/overview`. `UI_HTML` in [`src/presentation/pages/ui.ts`](../src/presentation/pages/ui.ts) is a template string whose `loadOverview()`, `renderOverview()`, `renderMain()`, and route handling live inside an inline script, not importable TypeScript functions. `renderOverview()` renders tables and the smell heatmap; the horizontal `.bar-row` charts are in `renderMain()`. There is no x-axis or time-series chart. `UI_ROUTES`, the `UiRoute` union, and `parseRoute()` in [`src/presentation/links.ts`](../src/presentation/links.ts) currently define session, project, and overview routes.

`findContextBombs()`, `findThrashLoops()`, and `findCacheCliffs()` in [`src/domain/rules/smells.ts`](../src/domain/rules/smells.ts) recompute deterministic findings from stored turns and tool calls. `computeBlame()` in [`src/domain/rules/blame.ts`](../src/domain/rules/blame.ts) attributes input in the last compaction segment and up to `BLAME_WINDOW_DEFAULT` (9) steps. `clusterTraps()` and `routingTable()` in [`src/domain/rules/traps.ts`](../src/domain/rules/traps.ts) and [`src/domain/rules/routing.ts`](../src/domain/rules/routing.ts) compute the existing cross-session views.

The current routing table is not the proposed turn-level spend series. `routingTable()` groups by the session's latest turn's agent and model, assigning the session's turn cost to that pair; the proposed series groups each `turns.agent`, `turns.provider_id`, and `turns.model_id` row separately. Sessions that switch agent or model can therefore have different values in the two views. The session-level routing table remains on the overview page; the time series must label its per-turn attribution separately.

## Session time and completion

`upsertSession()` in [`src/infrastructure/db/sqlite-trace-repository.ts`](../src/infrastructure/db/sqlite-trace-repository.ts) does not update `time_created` in its `ON CONFLICT` clause. `sessionOutcome()` and the `session.renamed` branch in [`src/infrastructure/opencode/ingestion.ts`](../src/infrastructure/opencode/ingestion.ts) pass `event.created` as `timeCreated`. A session first observed after a missed `session.created` event can therefore have a stored `time_created` later than its first turn. The inspected local snapshot includes one such session whose `time_created` is 634,382 ms later than its first turn's `time_started`, and one session with no turns.

For activity, `listSessions()` computes `last_activity` as `COALESCE(MAX(turns.time_ended), sessions.time_updated)` in [`src/infrastructure/db/sqlite-trace-repository.ts`](../src/infrastructure/db/sqlite-trace-repository.ts). It does not separately include tool-call or compaction timestamps; when no ended turn exists, it uses the session row's `time_updated`.

The current `Run.status` values are `started`, `succeeded`, `failed`, and `interrupted`, as defined in [`src/domain/entities/trace.ts`](../src/domain/entities/trace.ts). `session.idle` is absent from `EVENT_TYPES` and has no case in `OpencodeV2Ingestion.handle()` in [`src/infrastructure/opencode/ingestion.ts`](../src/infrastructure/opencode/ingestion.ts); `buildContainer()` subscribes to it separately in [`src/composition/container.ts`](../src/composition/container.ts). The event does not currently write a `runs` row.

## Existing snapshots and rule-change records

`GitRoiEngine.handle()` in [`src/infrastructure/opencode/git-roi.ts`](../src/infrastructure/opencode/git-roi.ts) writes VCS snapshots at run end. `buildContainer()` currently starts a cost backfill as an unawaited async task; it does not wait for that task before the event pump and HTTP server proceed. A metrics refresh that depends on repaired costs must change that ordering.

`NudgeEngine.settle()` in [`src/infrastructure/opencode/nudges.ts`](../src/infrastructure/opencode/nudges.ts) attempts `instructions.remove()`, swallows a removal error, then calls `markNudgesRemoved()` with the end event's `created` timestamp regardless. Thus `removed_at` means “end-event cleanup was attempted at this timestamp,” not “the instruction was successfully removed” or “the agent changed behavior.” `options.nudges === false` in `buildContainer()` skips `NudgeEngine`; an empty `nudges` table can mean disabled, not zero nudges.

`applyLastPatch()` in [`src/infrastructure/opencode/apply-patch.ts`](../src/infrastructure/opencode/apply-patch.ts) appends a patch to the project's AGENTS.md and makes no repository write. Mutation rows and session-scoped instruction updates do not identify a project-file edit, so the comparison requires a user-created marker.

## Local database observation

The following is an unverified local snapshot from a read-only query of `~/.tokentrail/traces.db` on 2026-12-06; it is not a project-wide baseline: 12 sessions, 38 run rows, 4,976 turns, 6 nudges (4 with `removed_at` set and 2 null), 5,058 tool calls (5,036 with `output_text`), and no revert rows. The date distribution uses `sessions.time_created`; the query was `SELECT date(time_created/1000,'unixepoch'), COUNT(*) FROM sessions GROUP BY 1`, where `GROUP BY 1` groups on the first selected expression. It returns two dates. A daily chart based on first-observed times therefore starts with at most two buckets.

# 3. Metric catalogue

The classifications describe data readiness. **(a)** means the value can be computed from current structured rows and backfilled. **(b)** means a marker or structured snapshot field must be added; retained JSON may permit a backfill, but the current schema has no column-backed series. **(c)** means the stated concept has no source data or definition and cannot be recovered by storing a snapshot.

The table and column names below come from `SCHEMA` in [`src/infrastructure/db/sqlite-trace-repository.ts`](../src/infrastructure/db/sqlite-trace-repository.ts), except where another source path is stated.

| Candidate | Class | Exact source and derivation | Safe interpretation |
| --- | --- | --- | --- |
| Total cost per session | **(a)** | Sum `turns.cost`, `compactions.cost`, and `aux_usage.cost` by `session_id`; `SqliteTraceRepository.listSessions()` in `src/infrastructure/db/sqlite-trace-repository.ts` aggregates these sources separately. | Define session cost as the sum of those three sources. A parent row excludes child-session cost. |
| Column-backed turn-token volume | **(a)** | Sum `turns.input_tokens`, `cached_tokens`, `output_tokens`, and `reasoning_tokens`. `TokenUsage` keeps output and reasoning separate (`src/domain/entities/trace.ts`); `tokenUsage()` maps them independently (`src/infrastructure/opencode/ingestion.ts`). `estimateCostUsd()` bills `output + reasoning` at the output rate (`src/domain/rules/cost.ts`); `test/cost.test.ts` names the test “reasoning tokens bill at the output rate (OpenCode's own math).” | Include reasoning as its own stored component: TokenTrail's stored fields and estimator treat it separately, and the dated local snapshot has 372 turns with both columns positive. Whether upstream OpenCode reports reasoning separately is not verified in this repository. This subtotal excludes cache-write tokens. |
| Cache-write token volume | **(b)** | `turns` has no `cache_write` column; `TokenUsage.cacheWrite` is present only inside `turns.tokens_json`. `promptSize()` in `src/domain/rules/cost.ts` includes `cacheWrite`. Backfill a `cache_write_tokens` snapshot field by parsing `tokens_json` where that field exists. | The current structured schema cannot chart cache-write volume per session. Leave it unavailable when JSON lacks a parseable value; do not silently treat it as zero. |
| Complete turn-token volume | **(b)** | Add the column-backed subtotal to `cache_write_tokens` in `metric_snapshots`; return a value only when `cache_write_missing_turns` is zero. | If any turn's `tokens_json` lacks a parseable cache-write value, show the column-backed subtotal and missing count but mark the complete total unavailable. |
| Cached-input ratio | **(a)** | `SUM(turns.cached_tokens) / SUM(turns.input_tokens + turns.cached_tokens)` by session. Inline `renderMain()` uses `cached / (input + cached)` in `src/presentation/pages/ui.ts`. | Use this fixed name and formula; return null when the denominator is zero. Cache-write is not part of this ratio. |
| Context-bomb count | **(a)** | Re-run `findContextBombs(toolCalls)` in `src/domain/rules/smells.ts` over `tool_calls.name`, `status`, and `output_text`. It estimates output size above 8,000 tokens using `CONTEXT_BOMB_THRESHOLD` and `estimateTokens()` in `src/domain/entities/smell.ts` and `src/domain/rules/estimate.ts`. | It counts any non-`called` output, including failed calls with output. `truncate()` in `src/infrastructure/db/sqlite-trace-repository.ts` caps stored `output_text` at 80,000 characters, so this estimate and the Context Blame estimate are capped too. |
| Thrash-loop count | **(a)** | Re-run `findThrashLoops(toolCalls)` in `src/domain/rules/smells.ts` over `tool_calls.name`, `input_summary`, `status`, and `output_text`; it recognizes three or more consecutive shell failures or repeated commands. | Preserve chronology: `getTrace()` orders calls by rowid, but backfill must sort by the owning turn's `seq`, then `time_called` and `tool_id`, before applying a consecutive-call rule. |
| Cache-cliff count | **(a)** | Re-run `findCacheCliffs(turns)` in `src/domain/rules/smells.ts` over `turns.input_tokens` and `cached_tokens`. `CACHE_CLIFF_DROP` is above 50%; `CACHE_CLIFF_MIN_PROMPT` is 2,000 tokens (`src/domain/entities/smell.ts`). | The existing function returns the first qualifying cliff per session, so this is zero or one, not a count of every drop. |
| Top-origin share of billed input | **(a)** | Use `computeBlame()` in `src/domain/rules/blame.ts`; take the largest `BlameItem.share` and cap it at 1. Its estimate uses tool output length divided by four and the billed input in the last compaction segment's last 9 steps. | This is an estimated recent-window share, not lifetime spend. The 80,000-character `output_text` cap also caps the estimate. Return null when no billed input or blame item exists. |
| Nudge count | **(a), if enabled is known** | Count `nudges` rows by `session_id`; the table has `time`, `kind`, `text`, and `removed_at`. | `options.nudges === false` skips `NudgeEngine` in `buildContainer()`. Store `nudges_enabled` per run; use null, not zero, when a session has mixed, unknown, or disabled runs. `removed_at` is the end-event time after a removal attempt, not proof the instruction was removed. |
| Same trigger recurred after a nudge | **(a) approximate; (b) exact prospectively** | The live tracker triggers at three consecutive shell failures or command repeats, three reads of the same file, or three edits of the same target (`createNudgeTracker()` in `src/domain/rules/nudges.ts`). A historical proxy compares a fresh post-nudge sequence of later `tool_calls` with the nudge kind until the `removed_at` end-event time. The live `inputSummary()` in `src/infrastructure/opencode/nudges.ts` chooses `command`, `filePath`, `path`, `pattern`, `query`, or `description`; it truncates at 160 chars, while the domain tracker normalizes to 80 chars. Ingestion's separate `inputSummary()` in `src/infrastructure/opencode/ingestion.ts` includes `url` and `prompt`, can fall back to JSON, and stores up to 160 chars. | `nudges` has no structured trigger key; `nudges.text` cannot reliably reconstruct it, so historical replay can diverge from live tracking. Add a canonical key to each `tool_calls` row and `nudges.trigger_key` at emission. Reset replay counters at each `session.execution.started`, as the live tracker does. `removed_at` marks the end event even if instruction removal failed. |
| Agent followed a nudge or improved because of it | **(c)** | No stored field records whether the model saw the instruction, followed it, or changed behavior because of it. | Do not call recurrence a success rate. No compliance or causal measurement is proposed. |
| Reverted / wasted burn | **(a)** | `AnalyzeSessionUseCase.revertedCost()` in `src/application/use-cases/analyze-session.ts` uses committed `reverts.to_message_id` and `turns.cost`; it returns 0 when the target is missing or absent from the turns. | This is turn cost only, not compaction/auxiliary cost. No revert rows exist in the dated local snapshot; show no history, not a zero trend. |
| Recurring-trap frequency across sessions | **(a)** | Re-run `analyze()` and `clusterTraps()` in `src/domain/rules/traps.ts`; count distinct sessions and findings separately. | `signatureOf()` maps all cache cliffs to one “cache cliff” signature. `totalSessionCost` is exposed in `/api/overview` JSON, not rendered on the page, and sums each distinct session's cost once, which `test/traps.test.ts` covers. |
| Spend share by observed agent/model pair | **(a)** | Group per-turn `turns.agent`, `provider_id`, and `model_id`, summing `turns.cost`; divide by total turn cost. Use `"build"` for a missing agent to match `routingTable()`, and `"unknown"` for a missing provider/model. | This differs from the overview routing table, which groups whole-session cost by the session's latest turn's agent and model. Both views must label their attribution basis. |
| Spend share by actual model/agent tier | **(c)** | No table or entity stores a tier. `routingTable()` decomposes each row into context per step and price per million billed tokens (cost per step = tokens per step × price per million / 1e6) and gives each its own note: a **price note** when the row's price per token is above 3x the same agent's cheapest **paid** pairing's price per token (a zero-cost tier is never the baseline), and a **context note** when the row's tokens per step is above 2x the same agent's median tokens per step. It runs on the summaries passed to it, which are the same at most 60 sessions the overview analyzes for smells and traps, not the full repository list. | `test/routing.test.ts` pins both rules. The rules are heuristics, not quality measures or a tier taxonomy. Rows are grouped by the session's latest turn's agent and model, so a session that used two models is attributed to one of them; per-turn attribution is the honest fix. |
| AGENTS.md rule-change time | **(b)** | Add an explicit marker. `applyLastPatch()` in `src/infrastructure/opencode/apply-patch.ts` appends to the file but writes no database event; `mutations` does not identify a project-file edit. | A marker is a user declaration, not a verified diff or proof a session loaded the rule. |

The existing session-level routing table remains on the overview page; the metrics tab adds per-turn pair spending. Also show a compact version of that per-turn series beside the table on the overview page. Label the table as whole-session attribution and the series as per-turn attribution.

# 4. Data model

Store one current aggregate snapshot per `session_id`. It includes all turns and runs for that session; a later run updates the same row. This avoids counting repeated executions as separate sessions, but it does not preserve intermediate per-run totals.

The x-axis source needs an explicit name. `sessions.time_created` is the first event time that created or upserted the session row, not a guaranteed session creation time: `upsertSession()` does not update it on conflict, and `sessionOutcome()` and the `session.renamed` handler pass `event.created`. Use that value as `first_observed_at`, label it “first observed activity,” and do not call it “session start.” Store `first_turn_started_at` from the earliest non-null `turns.time_started`; set `start_time_anomaly` when it precedes `first_observed_at`. Display anomalous points with a warning and exclude them from before/after cohorts. A session with no turns has `turn_count = 0`, `first_turn_started_at = NULL`, and no turn-token denominator; show it as “no turn data,” not as a zero-efficiency session. A pre-install session whose creation event was never captured may be first observed later and land in the wrong marker cohort; its true creation time cannot be reconstructed.

Add these tables and columns to the `SCHEMA` constant in [`src/infrastructure/db/sqlite-trace-repository.ts`](../src/infrastructure/db/sqlite-trace-repository.ts). Add `cache_write_tokens` by parsing `turns.tokens_json`; retain a missing-value count so an unavailable JSON value is not a zero.

| Table | Columns and types | Key and purpose |
| --- | --- | --- |
| `metric_snapshots` | `session_id TEXT`, `project_id TEXT`, `directory TEXT`, `parent_id TEXT`, `first_observed_at INTEGER`, `first_turn_started_at INTEGER`, `last_activity_at INTEGER`, `computed_at INTEGER`, `definition_version TEXT`, `turn_count INTEGER`, `start_time_anomaly INTEGER`, `is_complete INTEGER`, `nudges_enabled INTEGER`, `zero_cost_token_turns INTEGER`, `cache_write_tokens INTEGER`, `cache_write_missing_turns INTEGER`, `turn_cost REAL`, `compaction_cost REAL`, `aux_cost REAL`, `input_tokens INTEGER`, `cached_tokens INTEGER`, `output_tokens INTEGER`, `reasoning_tokens INTEGER`, `context_bomb_count INTEGER`, `thrash_loop_count INTEGER`, `cache_cliff_count INTEGER`, `blame_top_origin_name TEXT`, `blame_top_origin_summary TEXT`, `blame_top_origin_share REAL`, `blame_window_steps INTEGER`, `nudge_count INTEGER`, `nudge_recurrence_count INTEGER`, `nudge_eligible_count INTEGER`, `revert_count INTEGER`, `reverted_cost REAL` | `session_id` is the primary key. `is_complete` is derived from the highest-`run_order` `runs` row: terminal is complete; `started` or no rows is incomplete. `nudges_enabled` is true/false only when all runs have the same known setting; it is null for mixed or unknown history. A null blame field means no eligible billed input or origin. `definition_version` prevents mixing formulas. |
| `metric_trap_signatures` | `session_id TEXT`, `kind TEXT`, `signature TEXT`, `occurrences INTEGER` | Primary key `(session_id, kind, signature)`. Replace the session's rows in the same transaction as its snapshot. |
| `metric_spend_pairs` | `session_id TEXT`, `agent TEXT`, `provider_id TEXT`, `model_id TEXT`, `turn_cost REAL`, `turn_count INTEGER` | Primary key `(session_id, agent, provider_id, model_id)`. Missing agents use `"build"` to match `routingTable()`; missing provider/model labels use `"unknown"`. |
| `rule_markers` | `marker_id TEXT`, `directory TEXT`, `rule_label TEXT`, `marked_at INTEGER` | `marker_id` is the primary key. Store the raw project directory, label, and server timestamp. The API does not accept a `projectID` or the UI's hashed `projectKey()` as a substitute for a directory. |
| Existing `runs` | Extend `Run.status` with `"idle"` and add `run_order INTEGER` and `nudges_enabled INTEGER`; rows retain `session_id`, `status`, and `time`. | Allocate `run_order` monotonically per session through the existing `event_seq` mechanism and preserve it on duplicate natural-key upserts. Store the effective nudge option on each run start. The end marker is stored here. The terminal set is `succeeded`, `failed`, `interrupted`, and `idle`; `started` is nonterminal. No `runs` rows means incomplete. |
| Existing `tool_calls` and `nudges` | Add `tool_calls.nudge_key TEXT` and `nudges.trigger_key TEXT`. | Store the same canonical nudge comparison key on each completed call and on the nudge that it triggered. This makes future recurrence replay use the live tracker key rather than reconstructing it from display text. |

`TraceRepository` needs an uncapped `listKnownDirectories()` query using `SELECT DISTINCT directory FROM sessions WHERE directory IS NOT NULL`; do not validate with `ListProjectsUseCase`, because it builds its result from `listSessions()` and inherits its 500-row cap. It also needs paged session reads, latest-run-status reads ordered by `run_order`, snapshot and child-row upserts, and marker reads/writes. `BuildMetricsUseCase` and `RecordRuleMarkerUseCase` stay in the application layer; domain rules stay pure.

`SqliteTraceRepository.open()` runs `CREATE TABLE IF NOT EXISTS`; changing that declaration will not add columns to existing `runs`, `tool_calls`, or `nudges` tables. Add explicit migrations for `run_order`, `tool_calls.nudge_key`, and `nudges.trigger_key`, and test opening a database created by the current schema. Legacy `run_order` values can be assigned by time and rowid, but same-millisecond order remains unverified; treat tied legacy start/end rows as incomplete.

## Write and backfill behavior

1. Make `session.idle` a first-class ingestion event: add it to `EVENT_TYPES`, add a case in `OpencodeV2Ingestion.handle()` that records `Run.status = "idle"`, and extend the terminal-status set. Today `EVENT_TYPES` omits it and `buildContainer()` subscribes separately, so this is a code change, not an existing guarantee. The event pump writes the `runs` row before the metrics snapshot.
2. Derive `is_complete` from the highest-`run_order` row on every backfill or refresh. A latest `started` row or no run rows means incomplete; a latest `succeeded`, `failed`, `interrupted`, or `idle` row means complete. Storing `session.idle` in `runs` is what lets a rebuild preserve that observed end marker without a separate memory-only flag.
3. On startup, finish cost repair before refreshing metric snapshots. `buildContainer()` currently starts `turnsMissingCost(5000)` as a fire-and-forget async task and continues starting the event pump/server. Change it to await or chain repair, and gate live snapshot writes until that pass completes. Add cursor-based cost processing for all candidates; advance past turns that cannot be priced and persist `zero_cost_token_turns` so the UI can flag an unresolved cost.
4. Backfill every stored session through keyset pagination ordered by `(time_created, session_id)`. Do not reuse `BuildOverviewUseCase`'s 60-session analysis or `listSessions()`'s 500-row cap. Parse `tokens_json` for cache-write tokens and count rows where that field is unavailable.
5. At `session.execution.started`, mark the session incomplete. After ingestion and nudge cleanup, recompute its full-session snapshot on `session.execution.succeeded`, `.failed`, `.interrupted`, or `session.idle`. The snapshot's primary key and natural-key child rows make duplicate end events idempotent.
6. On each `session.execution.started`, store the effective `options.nudges` value in that run's `runs.nudges_enabled`. Derive the session snapshot field as true or false only when all observed runs agree; use null for mixed or historical-unknown settings. Show nudge metrics as unavailable for false or null, rather than confusing disabled/unknown with zero nudges.
7. Persist the nudge key at emission. `NudgeEngine.observe()` has the live observation when it records a nudge; extend the tracker decision to return its normalized key, then write it to `nudges.trigger_key` and to each `tool_calls.nudge_key` using the same helper. Replay resets counters at every `session.execution.started` and compares calls after `nudges.time` through the end-event timestamp in `removed_at`. Historical rows without these keys support only the approximate proxy in the catalogue.
8. Replace each session's trap-signature and spend-pair rows in the same transaction as its snapshot. Increment `definition_version` when formulas change and rebuild all snapshots before mixing versions.

`last_activity_at` must use the existing `listSessions()` definition exactly: `COALESCE(MAX(turns.time_ended), sessions.time_updated)`. Tool-call and compaction timestamps are not aggregated separately; when there is no ended turn, the fallback is the session row's `time_updated`. Use `first_observed_at` for chart x-coordinates and date buckets, and label them “first observed activity.” A session whose first turn predates its stored `time_created` is visible as a start-time anomaly but excluded from marker cohorts; a pre-install session without that evidence can still be assigned to the wrong side of a marker.

Daily and weekly summaries are derived from complete snapshots; no separate rollup table is needed. Group by `first_observed_at` in UTC and label buckets “first observed activity.” For cost means, include only sessions with no `zero_cost_token_turns` and report the excluded count. Sum token fields, but return the cache-write-inclusive total as unavailable when `cache_write_missing_turns > 0`. Calculate cached-input ratio from summed cached and uncached input, not an average of per-turn ratios. Sum smell and nudge counts; calculate recurrence as recurrences divided by eligible closed nudges, returning null when the denominator is zero. Average blame only across non-null shares. Group trap signatures by distinct sessions and findings separately; group spend from per-turn pair snapshots. Slice 1 supports only session granularity; daily and weekly summaries ship in Slice 4.

For marker `M`, the before cohort contains complete, non-anomalous sessions with `first_observed_at` within the preceding marker window (or retained-history start) and `last_activity_at < M.marked_at`. The after cohort contains complete, non-anomalous sessions with `first_observed_at >= M.marked_at` and `last_activity_at` before the next marker (or the query time). Count and exclude sessions crossing either marker boundary and start-time anomalies. Because `last_activity_at` does not separately include tool-call or compaction timestamps, a session with only non-turn activity after a marker can appear to have ended earlier under this definition.

# 5. API and UI

## API

Add:

- `GET /api/metrics?directory=<encoded-raw-directory>&markerId=<optional>` for the initial session series. The API takes the raw `sessions.directory`; it does not take `projectKey(directory)` or fall back to `project_id`. Granularity defaults to `session`; `session` is the only supported value in Slices 1–3. Return `400` for `day` or `week` until Slice 4 adds those rollups.
- `POST /api/metrics/markers` accepts `directory` and `ruleLabel`, sets `markedAt` on the server, and returns `201 Created`. Malformed JSON or missing/invalid fields return `400`; an unknown directory returns `404`.

Successful GET requests return `200` with `ok(json)`. Missing directories or unsupported query values return `400`; unknown directories or marker IDs return `404`.

Add `query: URLSearchParams` to `HttpRequest` in `src/presentation/controllers/protocols.ts`. `route()` in `src/infrastructure/http/server.ts` should set it from `new URL(req.url, base).searchParams`, while keeping `path` unchanged as the current query-stripped path. `HttpRequest` is constructed only in `route()` in that file; no query mechanism exists today. Controllers still match exact method/path, so `POST /api/metrics/markers` does not collide with `GET /api/metrics`.

Validate a marker's raw directory using a new uncapped repository method that selects distinct non-null `sessions.directory` values. Do not use `ListProjectsUseCase` for this check: it calls `listSessions()`, which has a 500-row cap. A session with only `project_id` and no directory cannot be marked because a project ID is not a filesystem path to AGENTS.md.

The following is an **illustrative target response shape**; values and identifiers are placeholders. `firstObservedAt`, `historyStart`, and `through` are millisecond timestamps. Each session point has its first-observed timestamp and run completeness. `pointCount` and `sessionCount` are both 2 here because there are two complete sessions in the returned series; the comparison has one before and one after, matching those points. Without `markerId`, `comparison` is null. Slices 1–3 return only the metrics implemented in those slices; later metric objects are omitted, not filled with zero.

```json
{
  "scope": { "directory": "/work/example" },
  "granularity": "session",
  "historyStart": 1700000000000,
  "through": 1700000250000,
  "pointCount": 2,
  "sessionCount": 2,
  "excludedIncompleteSessions": 0,
  "excludedStartTimeAnomalies": 0,
  "series": [
    {
      "firstObservedAt": 1700000000000,
      "sessionID": "session-before",
      "firstTurnStartedAt": 1700000000000,
      "lastActivityAt": 1700000050000,
      "complete": true,
      "startTimeAnomaly": false,
      "turnCount": 9,
      "computedAt": 1700000250000,
      "metrics": {
        "totalCost": 1.8,
        "zeroCostTokenTurns": 0,
        "tokens": {
          "input": 1000,
          "cached": 300,
          "cacheWrite": 50,
          "output": 200,
          "reasoning": 50,
          "columnBackedTurnTokens": 1550,
          "totalTurnTokens": 1600,
          "cacheWriteMissingTurns": 0
        },
        "cachedInputRatio": 0.23,
        "smells": {
          "contextBombs": 1,
          "thrashLoops": 0,
          "cacheCliffs": 0
        },
        "blame": {
          "topOrigin": "shell: cat large.log",
          "topOriginShare": 0.4,
          "windowSteps": 9
        },
        "nudges": {
          "enabled": true,
          "count": 1,
          "eligible": 1,
          "sameTriggerRecurrences": 0
        },
        "reverts": {
          "count": 0,
          "wastedCost": null
        },
        "traps": [
          {
            "kind": "context_bomb",
            "signature": "read: large.log",
            "occurrences": 1,
            "sessionCount": 1
          }
        ],
        "spendByPair": [
          {
            "agent": "build",
            "providerID": "provider-example",
            "modelID": "model-example",
            "turnCost": 1.8,
            "share": 1
          }
        ]
      }
    },
    {
      "firstObservedAt": 1700000200000,
      "sessionID": "session-after",
      "firstTurnStartedAt": 1700000200000,
      "lastActivityAt": 1700000250000,
      "complete": true,
      "startTimeAnomaly": false,
      "turnCount": 9,
      "computedAt": 1700000250000,
      "metrics": {
        "totalCost": 1.2,
        "zeroCostTokenTurns": 0,
        "tokens": {
          "input": 800,
          "cached": 400,
          "cacheWrite": 25,
          "output": 150,
          "reasoning": 25,
          "columnBackedTurnTokens": 1375,
          "totalTurnTokens": 1400,
          "cacheWriteMissingTurns": 0
        },
        "cachedInputRatio": 0.33,
        "smells": {
          "contextBombs": 0,
          "thrashLoops": 0,
          "cacheCliffs": 0
        },
        "blame": null,
        "nudges": {
          "enabled": true,
          "count": 0,
          "eligible": 0,
          "sameTriggerRecurrences": null
        },
        "reverts": {
          "count": 0,
          "wastedCost": null
        },
        "traps": [],
        "spendByPair": [
          {
            "agent": "build",
            "providerID": "provider-example",
            "modelID": "model-example",
            "turnCost": 1.2,
            "share": 1
          }
        ]
      }
    }
  ],
  "markers": [
    {
      "markerID": "marker-example",
      "ruleLabel": "request smaller file excerpts",
      "markedAt": 1700000100000
    }
  ],
  "comparison": {
    "markerID": "marker-example",
    "status": "descriptive_only",
    "before": {
      "sessions": 1,
      "meanTotalCost": { "value": 1.8, "sessions": 1 },
      "meanContextBombs": { "value": 1, "sessions": 1 }
    },
    "after": {
      "sessions": 1,
      "meanTotalCost": { "value": 1.2, "sessions": 1 },
      "meanContextBombs": { "value": 0, "sessions": 1 }
    },
    "deltaAfterMinusBefore": {
      "totalCost": -0.6,
      "contextBombs": -1
    },
    "excludedMixedSessions": 0,
    "excludedStartTimeAnomalies": 0
  }
}
```

In this shape, `totalCost` sums turn, compaction, and auxiliary cost. `columnBackedTurnTokens` sums input, cached input, output, and reasoning; `totalTurnTokens` adds cache-write only when every turn has a parseable value, otherwise it is null and `cacheWriteMissingTurns` reports coverage. The cached-input ratio is cached divided by input plus cached. `complete` is derived from the latest `runs` status; `startTimeAnomaly` means the first turn predates `firstObservedAt`. `blame.topOriginShare` is capped at 1 and covers only the last compaction segment's last 9 steps. `nudges.enabled` is true or false only when every run's setting is known and consistent; it is null for mixed or unknown history. `sameTriggerRecurrences` is a detector recurrence proxy, not nudge success, and is null when no end-bounded nudge is eligible. `traps.occurrences` counts findings while `traps.sessionCount` counts distinct sessions. `spendByPair.share` divides the pair's turn cost by total turn cost in the selected scope and is null for a zero denominator. `reverts.wastedCost` is null until a revert row exists in scope. Each comparison mean carries its own eligible-session count. The example has one before and one after point, and its means match those point values.

For the before/after card, calculate `deltaAfterMinusBefore` as after mean minus before mean. Show cohort counts and metric-specific eligible counts. Label the result “descriptive only”; do not color a negative value as a proven improvement. Return null means and no delta when a cohort has no eligible sessions.

The request body for a marker must be JSON. `readBody()` in `src/infrastructure/http/server.ts` currently parses JSON regardless of `Content-Type`, and the server has no `Origin`/CORS check. In `route()`, check headers before calling `readBody()` for `POST /api/metrics/markers` and `POST /api/patch`: require `Content-Type: application/json` and reject a present foreign `Origin` (allow no `Origin` for local CLI requests). Return `415` for a wrong content type and `403` for a foreign origin.

## UI

Add a “Metrics” tab to `UI_HTML` in `src/presentation/pages/ui.ts`. The shareable `/metrics` route needs all four updates: add it to the `UiRoute` union and `UI_ROUTES` in `src/presentation/links.ts`, add it to `parseRoute()`, and add the `TT.metrics` branch to the inline `routeFromLocation()`/`applyRoute()` logic in `UI_HTML`. Updating `links.ts` alone will not make the inline page render the metrics view. The view functions are inside the inline script string, not importable TypeScript.

Use small inline SVG charts with one dot per complete unique session, ordered and labeled by “first observed activity.” Show `startTimeAnomaly` points as muted warnings and exclude them from marker cohorts. A no-turn session remains visible with `turnCount: 0`, but turn-token and cached-input measures are unavailable. Draw the marker line and show sessions whose activity crosses it as muted points excluded from both cohorts. Existing `.bar-row` charts are single-value comparisons, not time series; the page has no chart library.

Slice 3 ships session-granularity charts for total cost, complete turn-token volume, cached-input ratio, and the three smell counts. If a turn's cache-write field is unavailable, show the column-backed subtotal and its missing-field count, not a complete total. Daily and weekly choices are not accepted until Slice 4; the API returns `400` for those granularities before then. Do not add a trend arrow or a percentage-change badge.

Concrete flow: the user edits project guidance to request smaller file excerpts, then sends `POST /api/metrics/markers` with the raw directory and a label. The server records `markedAt`; `GET /api/metrics?directory=...&markerId=...` returns the complete, non-anomalous before and after cohorts, their means, and counts. The marker is a user declaration, not a file diff or proof that a session loaded the rule.

# 6. Alternatives and decision

The decision requested from the TokenTrail maintainers is whether to approve a session-level history with explicit rule markers as the first version.

- **Keep the current recent-session view only:** rejected because the overview recomputes a moving window and leaves no baseline to compare.
- **Store immutable per-run metric deltas:** not chosen for the first version because the requested measures are defined over full sessions, and a session can contain several runs. Per-run history would need separate run-scoped definitions for smells, blame, and reverts.
- **Persist a separate daily rollup table:** rejected for the first version because the source rows can backfill session snapshots and daily history currently has only two buckets. Derive day/week buckets from snapshots in Slice 4.
- **Infer rule markers from Git history:** rejected because a commit timestamp is not the time a rule became effective; edits may also be uncommitted or made outside Git. The manual marker records the user's declared effective time.

## Dependencies

The history view depends on durable run-end rows, including the new `idle` status; a migration for existing `runs`, `tool_calls`, and `nudges` tables; and a startup sequence that finishes cost repair before snapshot refresh. Marker creation also depends on a raw session directory. Without it, the API must not substitute `project_id`.

The implementation must complete those data and API changes before the first chart is shipped. Otherwise the UI cannot distinguish incomplete sessions, unknown nudge settings, or costs not yet repaired.

## Decision requested

Approve or reject the session snapshot, manual marker, and before/after cohort contract together. The marker is the only proposed record of when the user says a rule took effect; it does not prove that the file changed or that a session loaded the rule.

# 7. Implementation plan

| Slice | Files touched | Tests and acceptance |
| --- | --- | --- |
| 1. Persist session snapshots and terminal status | Add `src/domain/entities/metrics.ts` and `src/domain/rules/metrics.ts`; extend `src/domain/entities/trace.ts`, `src/infrastructure/opencode/ingestion.ts`, `src/application/ports/trace-repository.ts`, and `src/infrastructure/db/sqlite-trace-repository.ts`. Add `session.idle` to `EVENT_TYPES` and `handle()`, record `runs.status = "idle"`, allocate `runs.run_order` through `event_seq`, record `runs.nudges_enabled`, derive `is_complete` from the terminal-status set, and make `buildContainer()` await or chain cost repair before snapshot backfill. Persist first-observed time, its turn-time anomaly, turn count, cache-write availability, and nudge-setting coverage. | Add `test/ingestion.test.ts` and `test/metrics.test.ts`; extend `test/store.test.ts` and `test/container.test.ts`. Test an idle-only session as complete, a session with no run rows as incomplete, start/end events with the same millisecond timestamp, migration ordering and idempotence for legacy runs/tool_calls/nudges tables, a later `time_created` than first turn, a zero-turn session, cache-write parsing/missing JSON, disabled versus zero and mixed-setting nudges, sessions beyond 500, duplicate terminal events, and cost-repair ordering. |
| 2. Add rule markers and the session metrics API | Add `src/application/use-cases/metrics.ts` and `src/presentation/controllers/metrics-controller.ts`; extend `src/application/ports/trace-repository.ts`, `src/infrastructure/db/sqlite-trace-repository.ts`, `src/presentation/controllers/protocols.ts`, `src/infrastructure/http/server.ts`, and `src/composition/container.ts`. Add uncapped `listKnownDirectories()`, raw-directory validation, `query: URLSearchParams`, and Content-Type/Origin guards for both marker and patch POSTs. | Add `test/metrics-controller.test.ts`; extend `test/store.test.ts`, `test/metrics.test.ts`, and `test/http.test.ts`. Cover directory validation beyond the 500-session cap, malformed body `400`, successful marker `201`, exact query parsing, foreign `Origin`, and non-JSON content type. |
| 3. Ship the first user-visible Metrics tab | Update `src/presentation/pages/ui.ts` and `src/presentation/links.ts`: add `/metrics` to the `UiRoute` union, `UI_ROUTES`, and `parseRoute()`, add the inline `/metrics` router branch, and show a compact per-turn spend-share series beside the existing session-level routing table in `renderOverview()`. | Add `test/metrics-ui.test.ts` that executes the inline router with `/metrics` and asserts it dispatches the metrics view; extend `test/links.test.ts` for `parseRoute()`. Verify the rendered SVGs in a browser before release; a string assertion cannot confirm their scales or labels remain readable. |
| 4. Add structured nudge replay and extended rollups | Extend `src/domain/rules/metrics.ts`, `src/domain/rules/nudges.ts`, `src/infrastructure/opencode/nudges.ts`, `src/infrastructure/opencode/ingestion.ts`, `src/infrastructure/db/sqlite-trace-repository.ts`, `src/application/use-cases/metrics.ts`, and `src/presentation/pages/ui.ts` for shared nudge keys, recurrence, Context Blame, reverts, trap signatures, pair spend, and daily/weekly summaries. Confirm `totalSessionCost` in `src/domain/rules/traps.ts` still sums each distinct session's cost once before exposing it through the API. | Extend `test/nudges.test.ts`, `test/overview.test.ts`, `test/metrics.test.ts`, `test/store.test.ts`, and `test/ingestion.test.ts`. Cover counter resets per run, key equivalence, missing/active `removed_at`, 80/160-character divergence, disabled-nudge availability, cache-cliff signature collapse, distinct-session counts, unknown revert targets, and zero-cost routing baselines. |

After each slice, require `bun test` and `bunx tsc --noEmit`. `tsconfig.json` sets `erasableSyntaxOnly`; [`ARCHITECTURE.md`](../ARCHITECTURE.md) names the corresponding constraints: no enums or constructor parameter properties.

**First user-visible slice risk:** a short, descending set of points can still look like a trend. The dated local snapshot has 12 sessions over two first-observed dates, and daily granularity is not supported until Slice 4. The UI should show the history start and point count, use raw session dots, omit trend arrows and percentage-change badges, and label marker comparisons descriptive-only. Those choices reduce misreading; they do not make a small sample conclusive.

# 8. Honest caveats

| Caveat | What a reader could misread | Handling |
| --- | --- | --- |
| A before/after marker does not establish cause. | A lower after-mean may reflect task mix, model choice, provider behavior, or another change rather than the marked rule. | Show the marker label, means, raw points, and both session counts. No causal mitigation is proposed. |
| A rule marker is a user declaration, not a file audit. | The marker may not match the exact time a rule became effective, and it does not prove a session loaded that rule. `applyLastPatch()` in `src/infrastructure/opencode/apply-patch.ts` appends the file but records no database event. | Store the label and timestamp as entered; no file-diff or instruction-loading verification is proposed. |
| A local browser can write a marker. | `readBody()` in `src/infrastructure/http/server.ts` parses JSON regardless of `Content-Type`, and the server has no `Origin`/CORS check. A foreign page could POST to `127.0.0.1:4319` and move a before/after boundary. Existing `POST /api/patch` has the same exposure. | Require JSON content type and reject a foreign `Origin` for both marker and patch POSTs. |
| The available baseline is short. | The local snapshot on 2026-12-06 covers two first-observed dates; a handful of session dots can look like a durable trend. | The initial UI uses per-session dots, states the history start and point count, and shows no trend arrow or percentage-change badge. |
| First observed activity is not guaranteed session creation time. | `upsertSession()` leaves `time_created` unchanged on conflict; `sessionOutcome()` and `session.renamed` can set it from a later event. A pre-install session may therefore land in the wrong marker cohort. | Label the x-axis “first observed activity,” flag sessions whose first turn predates it, and exclude those anomalies. No reconstruction is proposed for a pre-install start that left no earlier event. |
| The cohort end time excludes direct non-turn timestamps. | `listSessions()` defines `last_activity` as `MAX(turns.time_ended)` falling back to `sessions.time_updated`; tool-call and compaction times are not separately included. A non-turn-only activity after a marker can be missed. | Use the same named definition for reproducibility and expose it in the UI. No alternative activity-time definition is proposed in this version. |
| Completion depends on a code change. | Current `session.idle` handling writes no `runs` row, so an idle-only session cannot be proven complete by a rebuild. | Add the ingestion case and terminal `idle` run status before enabling the chart. Until then, a run-less session is incomplete and excluded. |
| Legacy run-order ties cannot be proven. | Existing `runs` rows have `session_id`, `status`, and millisecond `time` but no event sequence; two statuses with the same time may not reveal which came last. | Assign `run_order` to new run records. Migrate old rows by time and rowid; treat tied legacy start/end records as incomplete until a new terminal event is observed. |
| Snapshots are full-session aggregates, not run deltas. | A session with multiple executions may look like one task observation; a resumed session changes its cumulative value after its first-observed bucket was assigned. | Label the unit “session,” show parent/child links, and expose `computedAt`. No immutable per-run history is proposed in this version. |
| Some sessions have no turns. | A zero-turn session can be mistaken for a zero-cost or efficient session. | Keep it visible with `turnCount: 0`; show turn-derived token and ratio metrics as unavailable, not zero. |
| Parent and child costs are separate. | `sessions.parent_id` links a subagent session to its parent, but the parent's cost total does not include that child. Summing both as separate tasks can duplicate task observations. | Keep per-session cost scoped to `session_id` and show the parent/child relationship. No top-level task rollup is proposed in this version. |
| Cost can change after collection. | `turnCost()` and `auxCost()` in `src/infrastructure/opencode/ingestion.ts` can estimate cost, and `buildContainer()` can later reprice zero-cost turns. | Display `computedAt`, zero-cost candidates, and the cost definition. No historical price lock is proposed. |
| Cache-write data is not a structured turn column. | `promptSize()` includes `cacheWrite`, but `turns` stores it only in `tokens_json`; a parse failure could make a total token series look complete when it is not. | Store a missing-field count and show the full total only when every turn is parseable. No recovery is proposed for a missing JSON value. |
| Reasoning usage semantics have a boundary. | TokenTrail stores `output` and `reasoning` separately and prices both at the output rate, but this repository does not verify how upstream OpenCode defines those fields. | Include the two stored fields separately and state the formula. No upstream usage claim is made. |
| Context Blame is an estimate over a small window. | The largest origin may be mistaken for exact lifetime billed input. `computeBlame()` uses the last compaction segment and up to 9 steps; `truncate()` caps source output at 80,000 characters. | Label it as a capped estimate for that window, not a whole-session bill. |
| Some tool output is missing from history. | In the dated local snapshot, 5,036 of 5,058 tool calls have `output_text`; missing or truncated text can lower both smell and blame estimates. | Show the missing-output coverage. No recovery is proposed for tool output that was not retained. |
| Cached-input ratio is provider-dependent. | A ratio change may come from cache policy or prompt shape, not an agent becoming more or less efficient. | Label it as observed cache usage and show model/provider context when available. |
| Nudge cleanup is not nudge success. | `NudgeEngine.settle()` swallows an instruction-removal error, then records `removed_at` at the end event's time. The field does not prove removal or that the agent followed the advice. | Label the measure as same-trigger recurrence. Historical recurrence remains approximate because live and ingestion key extraction differ and no structured key was stored. |
| Disabled nudges are not zero nudges. | `options.nudges === false` skips `NudgeEngine`, leaving no nudge rows; one session may also contain runs with different settings. | Persist the setting per run and show nudge metrics as unavailable when disabled, mixed, or historically unknown. |
| No revert rows means no revert history. | A zero-valued series could be mistaken for evidence that no work was wasted. `revertedCost()` also returns 0 when `toMessageID` is absent from turns. | Show “no revert history” until a revert is observed, and label the missing-target case as zero under the existing rule. |
| Routing is a session-level heuristic, not a tier or quality measure. | `routingTable()` excludes zero-cost pairings from its price baseline, sees at most the same 60 sessions the overview analyzes for smells and traps, groups by the session's latest turn's agent and model, and reports a price note and a context note separately instead of one cost-per-step flag. | Show the session-level route and per-turn spend series as different attributions. No quality metric or actual tier taxonomy is proposed. |
| Trap groups have known limits. | `signatureOf()` collapses all cache cliffs into one signature. `totalSessionCost` is present in `/api/overview` JSON but not rendered on the page, and it sums each distinct session's cost once, which `test/traps.test.ts` covers. | Expose that cost field with the cluster's distinct-session count beside it. |
| Historical coverage starts when events were retained. | A backfill may be mistaken for a complete history before nudges, mutations, VCS snapshots, or reverts were recorded. | Show first-observed history and mark absent feature data unavailable. No reconstruction is proposed for events that were never stored. |
