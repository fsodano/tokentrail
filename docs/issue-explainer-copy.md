# TokenTrail issue explainer copy

These strings explain TokenTrail labels to the person reading the local OpenCode session or across-sessions dashboard. Each entry has a one-sentence hover tip and a short click explanation with the trigger, action, and limit; the copy map at the end is the transcription source. A step is one stored assistant model call; a compaction is when OpenCode rewrites session history, and a segment is a run of steps split at each compaction. Cached input is prompt tokens served from the provider's prompt cache; uncached input is prompt tokens not served from that cache, and together they are billed prompt tokens. Cache-write tokens are prompt tokens the provider stores in its cache; tool-output token sizes are estimates from saved text, not provider-reported counts; the metrics terms at the end are proposed, not built, and keys `rule_marker`, `cohort`, and `first_observed` map to their corresponding prose sections.

## `context_bomb`

**Label:** `context_bomb` (rule name: Context Bomb)

**Hover:** A finished tool call returned enough text that later steps may count it again as input.

**Click:** A Context Bomb marks a finished tool call whose saved text estimates above 8,000 tokens. The estimate divides stored characters by four and rounds up; a later step before the session history is rewritten can count the output again as input. Narrow the command or ask for a smaller excerpt before returning large text. Stored tool output is capped at 80,000 characters, so the estimate has a ceiling of 20,000 tokens; outputs above 15,000 estimated tokens are high severity. It does not show the provider's exact token count or the exact cost of the later inputs.

**Rule and source:** `CONTEXT_BOMB_THRESHOLD = 8_000` and `CONTEXT_BOMB_SEVERE = 15_000` are defined in `src/domain/entities/smell.ts`. `findContextBombs()` in `src/domain/rules/smells.ts` skips outputs at or below 8,000 and sets high severity only above 15,000. `estimateTokens()` in `src/domain/rules/estimate.ts` returns `Math.ceil(text.length / 4)`; `MAX_OUTPUT_CHARS = 80_000` and `truncate()` in `src/infrastructure/db/sqlite-trace-repository.ts` cap saved text. `AnalyzeSessionUseCase.execute()` in `src/application/use-cases/analyze-session.ts` analyzes stored traces.

## `thrash_loop`

**Label:** `thrash_loop` (rule name: Thrash loop)

**Hover:** Three consecutive shell calls all failed, or the same command repeated three times; inspect the error before retrying.

**Click:** A Thrash loop marks at least three consecutive shell calls that all fail, or a run of shell calls in which the same command appears three times after whitespace is collapsed and only its first 60 characters are compared. A failure is a failed tool status or a non-zero exit code found in output; a completed non-shell call ends the run. Only the maximal qualifying window is kept per uninterrupted shell run; a longer qualifying window replaces its earlier finding rather than adding one per group of three. Read the error and change the command or cap its output before retrying. The finding identifies repeated behavior, not the exact spend or whether any retry was useful.

**Rule and source:** `THRASH_MIN_CONSECUTIVE = 3` and `SHELL_TOOLS = ["bash", "shell", "terminal"]` are in `src/domain/entities/smell.ts`. `findThrashLoops()` in `src/domain/rules/smells.ts` reports a window of at least 3 calls when all calls fail or one normalized command appears 3 times. `normalizeCommand()` collapses whitespace and truncates commands to 60 characters. The rule tracks `reportedSize` and replaces the same run's earlier finding when a longer window qualifies; failures include a failed status or a non-zero exit code in output.

## `cache_cliff`

**Label:** `cache_cliff` (rule name: Cache cliff)

**Hover:** Less input came from cached reuse; review recent prompt changes.

**Click:** A Cache Cliff marks the first qualifying step where the share of prompt input reused from cache falls by more than 50 percentage points from the previous qualifying step. A step qualifies only when uncached plus cached prompt input reaches 2,000 tokens. Check recent instruction, tool, model, or context changes and compare the affected step. The detector returns only the first qualifying drop per session. It does not prove that a prompt change caused the drop.

**Rule and source:** `CACHE_CLIFF_DROP = 0.5` and `CACHE_CLIFF_MIN_PROMPT = 2_000` are in `src/domain/entities/smell.ts`. `findCacheCliffs()` in `src/domain/rules/smells.ts` computes `cached / (cached + uncached)`, skips steps below `CACHE_CLIFF_MIN_PROMPT`, and returns the first step where `previousRatio - ratio > CACHE_CLIFF_DROP`.

## Tool context delta and top context polluters

**Label for `tool_context_delta`:** `Top Context Polluters — tool output × turns it lingers` (the visible page heading; Tool Context Delta is the metric name in the product docs).

**Hover for `tool_context_delta`:** A tool's saved text is estimated once, then counted again in each later step until the session history is rewritten.

**Click for `tool_context_delta`:** Tool Context Delta estimates each finished tool output from saved text, then multiplies it by later steps in the same segment (a run of steps split when OpenCode rewrites history in a compaction). Illustrative example: a tool returns a large file -> later steps keep it in their prompt -> the estimate accumulates once per step. Use the waterfall to find outputs that linger and narrow the command or request a shorter excerpt. The list shows the 12 largest estimated totals, with a dollar estimate only when a model price is known. Stored output is capped at 80,000 characters, so estimates can undercount large results and are not provider token counts.

**Label for `polluter`:** `est {outputTokens} tokens × {lingerTurns} later steps` (the values are filled in for each row).

**Hover for `polluter`:** This row ranks one finished tool output by its estimated size multiplied by the later steps that still carry it.

**Click for `polluter`:** Each row is one finished tool output ranked by estimated cumulative billed input. Read `est output tokens × later steps` as the size estimate times how many later steps carry it before a compaction rewrites session history. The right-hand value is an estimated token total; a dollar figure appears only when the model price is known. Use the largest rows to narrow noisy outputs. This is a model of repeated input, not an exact provider bill, and the stored-text cap can change the ranking.

**Rule and source:** `splitSegments()` and `computeDelta()` in `src/domain/rules/delta.ts` split the trace at compaction boundaries, estimate output with `Math.ceil(text.length / 4)`, and calculate `cumulativeTokens = outputTokens * linger`, where `linger` is the number of later turns. The rule skips unfinished calls and sorts polluters by cumulative estimated tokens. `renderMain()` and `waterfall()` in `src/presentation/pages/ui.ts` show the first 12 polluters and the `est … tokens × … later steps` text. `MAX_OUTPUT_CHARS = 80_000` and `truncate()` in `src/infrastructure/db/sqlite-trace-repository.ts` cap the saved text used by the estimate.

## `wasted burn`

**Label:** `wasted burn`

**Hover:** Spend after a committed revert is counted as the cost of steps rolled back from session history.

**Click:** Wasted burn sums turn costs after the latest committed revert target, the message history returned to. Staged reverts are ignored; a missing target yields zero, and auxiliary/compaction costs are excluded. Review the revert boundary before treating it as avoidable. When no positive rolled-back cost is found, the tile shows `—`. Turn costs may be reported or estimated from stored tokens and model prices; estimates are not comparable across sessions if only one provider reports cache-write tokens, which the estimator bills but the turns table stores only in `tokens_json`. The figure is not an invoice and does not prove all later work was unnecessary or capture every undone effect.

**Rule and source:** `AnalyzeSessionUseCase.revertedCost()` in `src/application/use-cases/analyze-session.ts` selects the last revert whose `kind === "committed"` and has `toMessageID`, then applies `trace.turns.slice(cut + 1).reduce((s, t) => s + t.cost, 0)`. A missing target returns `0`. `AnalyzeSessionUseCase.execute()` passes that sum to `analyze()` in `src/domain/rules/smells.ts`. `renderMain()` in `src/presentation/pages/ui.ts` uses `t.revertedCost > 0 ? fmt$(t.revertedCost) : "—"`. `TokenUsage.cacheWrite` in `src/domain/entities/trace.ts` is billed by `estimateCostUsd()` in `src/domain/rules/cost.ts` as `tokens.cacheWrite * price.cacheWrite`; `upsertTurn()` serializes token usage to `tokens_json` in `src/infrastructure/db/sqlite-trace-repository.ts`, whose `turns` table has no `cache_write_tokens` column.

## `aux + compaction`

**Label:** `aux + compaction`

**Hover:** Adds recorded auxiliary usage and history-rewrite cost to the session's model-step cost.

**Click:** Session cost adds turn cost, auxiliary usage outside regular steps (such as title generation), and compaction cost (history-rewrite cost). The `aux + compaction` tile groups the latter two; reported costs are kept, and missing costs may be estimated from stored tokens and model prices. Check this amount alongside turn cost when comparing sessions. Estimated costs are not comparable across sessions if the provider reports cache-write tokens for one session but not the other; the estimator bills them, but the turns table stores them only inside `tokens_json`. A zero does not prove no auxiliary work occurred if the trace had no reported cost and no price was available.

**Rule and source:** `analyze()` in `src/domain/rules/smells.ts` sums compaction costs with `compactions.reduce((s, c) => s + (c.cost ?? 0), 0)`; `AnalyzeSessionUseCase.execute()` in `src/application/use-cases/analyze-session.ts` sums auxiliary usage with `trace.auxUsage.reduce((s, a) => s + a.cost, 0)`. `AuxUsage` in `src/domain/entities/trace.ts` covers model spend outside a turn, including titles and one-shot generation. `OpencodeV2Ingestion.auxCost()` in `src/infrastructure/opencode/ingestion.ts` keeps reported cost or estimates it from token counts and model prices. `estimateCostUsd()` in `src/domain/rules/cost.ts` includes `tokens.cacheWrite * price.cacheWrite`; `upsertTurn()` stores token usage in `tokens_json`, but the `turns` table in `src/infrastructure/db/sqlite-trace-repository.ts` has no `cache_write_tokens` column. `renderMain()` in `src/presentation/pages/ui.ts` shows `t.cost + t.auxCost + t.compactionCost` as session cost.

## Subagent sessions

**Label:** `subagent of <parent session ID prefix>…` (the page shows the first 12 characters of the parent ID).

**Hover:** This session is linked to a parent; its cost remains separate from the parent's cost.

**Click:** A subagent session is a child session linked to a parent; the sidebar nests it under the parent. TokenTrail sums each session's own turns, auxiliary usage, and compaction cost, so the parent's displayed cost does not include child cost. Open both sessions when checking total spend; the dashboard does not show a combined parent-task total. The link proves a stored parent-child relationship, not that the child succeeded or that its work was accepted.

**Rule and source:** `SqliteTraceRepository.listSessions()` in `src/infrastructure/db/sqlite-trace-repository.ts` sums cost with `SUM(cost) FROM turns t WHERE t.session_id = s.session_id`; its `children` count selects `parent_id = s.session_id`. `renderMain()` and `sessionTree()` in `src/presentation/pages/ui.ts` show `subagent of ` followed by `parentID.slice(0, 12)` and nest child rows; `analyze()` in `src/domain/rules/smells.ts` covers one session trace at a time.

## Recurring token traps

**Label:** `Recurring Token Traps — same expensive habit, many sessions`

**Hover:** Groups the same kind of recorded problem across sessions and separates finding counts from session counts.

**Click:** A trap cluster groups findings with the same smell kind and recorded pattern, called a signature, across the analyzed sessions. The `times` column (`occurrences`) counts each finding; `sessions` counts distinct session IDs, and `totalSessionCost` adds each distinct session's cost once, though the current page does not display that field. Signatures are shortened from tool or command evidence, and every cache cliff (a drop in cached input reuse) uses one shared signature, so a match need not mean identical full inputs. Inspect the examples before changing a rule; the repository list is capped at 500 sessions, and the overview clusters only its 60 most recent rows, not all stored history.

**Rule and source:** `clusterTraps()` and `signatureOf()` in `src/domain/rules/traps.ts` use `const key = \`${smell.kind}|${signature}\``, increment `cluster.occurrences++` for every finding, and add `input.cost` only when the session is not already in `cluster.sessions`. The function shortens context-bomb input summaries to 32 characters and thrash commands to 48 characters; every cache cliff maps to `cache cliff`. `SqliteTraceRepository.listSessions()` in `src/infrastructure/db/sqlite-trace-repository.ts` limits the session list to 500. `BuildOverviewUseCase.execute()` in `src/application/use-cases/overview.ts` then analyzes only `OVERVIEW_SESSION_LIMIT = 60` recent sessions for traps, routing, and the heatmap.

## Routing rows and notes

**Row label:** `Model Routing — observed spend per agent + model`

**Price note label:** `▲ price per token is {ratio}x this agent's cheapest paid tier` (the page fills in the observed ratio).

**Hover for `routing_price_note`:** The row's observed spend per million prompt tokens is high compared with the same agent's cheapest paid pairing.

**Click for `routing_price_note`:** A routing row groups whole sessions by the agent and model used on each session's latest step. The price note fires when observed session spend per million billed prompt tokens (uncached plus cached input) exceeds 3x that agent's cheapest paid pairing. Compare it with the context note before changing models; free or zero-cost pairings never set the price baseline. A session that switched models is assigned to its latest pairing, so this is not a per-step price history or a quality score.

**Context note label:** `▲ cost here is driven by context ({rowTokens} tokens per step against {medianTokens} typical), not by price` (the page fills in rounded token counts).

**Hover for `routing_context_note`:** This row sends much more model input per step than the typical row for this agent.

**Click for `routing_context_note`:** A routing row groups whole sessions by the agent and model used on each session's latest step. The context note fires when the row's average billed prompt tokens per step are above twice the median, the middle value among that agent's rows. Billed prompt tokens combine uncached and cached input. Check whether the extra context is needed before changing models; the price note separately compares observed spend per million prompt tokens. A session that switched models is assigned to its latest pairing, and a high context count does not prove the extra input was unnecessary.

**Rule and source:** `routingTable()` in `src/domain/rules/routing.ts` groups by the latest turn's agent and model. It calculates `tokens = list.reduce((sum, s) => sum + s.input + s.cached, 0)` and `costPerMillionTokens = (cost / tokens) * 1e6`; `PRICE_NOTE_MULTIPLE = 3` compares this observed ratio with the same agent's cheapest positive-priced pairing, never a free or zero-cost pairing. `CONTEXT_NOTE_MULTIPLE = 2` compares billed prompt tokens per step with the same agent's median; `lowerMedianOf()` chooses the lower middle value when the row count is even. These are heuristics, not quality ratings or official model tiers. The current overview passes its most recent 60 sessions into `routingTable()`; `listSessions()` in `src/infrastructure/db/sqlite-trace-repository.ts` returns at most 500.

## Smell heatmap

**Label:** `Smell Heatmap — recent sessions`

**Hover:** Each cell marks which problem types appeared in one displayed recent session.

**Click:** Each cell is one session, and each dot marks a distinct smell kind found in that session; dot color identifies Context Bomb, Thrash Loop, or Cache Cliff. The overview analyzes up to 60 recent sessions, and the page renders only the first 24 cells. Open a cell to inspect the session's finding. The heatmap shows presence, not severity, finding count, or all stored history.

**Rule and source:** `BuildOverviewUseCase.execute()` in `src/application/use-cases/overview.ts` stores `smellKinds: [...new Set(analysis.smells.map((s) => s.kind))]` for up to `OVERVIEW_SESSION_LIMIT = 60` sessions. `renderOverview()` in `src/presentation/pages/ui.ts` renders `o.sessions.slice(0, 24)` and maps each smell kind to a dot color.

## Context blame

**Label:** `Context Blame — last 9 steps`

**Hover:** Estimates how much of recent model input came from earlier tool outputs.

**Click:** Context Blame estimates how much billed prompt input in the last 9 steps of the last compaction segment, the steps after the most recent history rewrite if there was one, can be traced to earlier tool outputs. Each output estimate is multiplied by the later window steps that still carry it; the denominator includes cached and uncached input. Use the largest origin to find output worth shortening or replacing. If the segment has fewer than 9 steps, the available steps form the window; stored output is capped at 80,000 characters, which caps its size estimate too. The page lists only the 12 largest estimated origins. The share is an estimate, not proof the output caused the billed input or could have been removed.

**Rule and source:** `BLAME_WINDOW_DEFAULT = 9` and `computeBlame()` in `src/domain/rules/blame.ts` select the last segment from `splitSegments()` in `src/domain/rules/delta.ts`, then use `segment.turns.slice(-windowSize)`. Billed input is `turn.tokens.input + turn.tokens.cacheRead`; output size is estimated with `Math.ceil((call.outputText?.length ?? 0) / 4)`. `computeBlame()` returns at most 12 origins. `MAX_OUTPUT_CHARS = 80_000` and `truncate()` in `src/infrastructure/db/sqlite-trace-repository.ts` cap the saved tool text.

## Live nudges

**Label:** `Live Nudges`

**Hover:** TokenTrail adds a short instruction after a watched tool-use pattern for the next model step.

**Click:** A nudge is a temporary session instruction written after a watched tool pattern and made available at the next step boundary. It fires after 3 consecutive shell failures, 3 uses of the same shortened command, or 3 reads or edits of the same target during one run; repeat, read, and edit counters are tracked per target, not as consecutive sequences. Read the nudge and decide whether to change the next command; an empty list can also mean nudges are disabled. At run end, TokenTrail attempts to remove the instruction and marks it cleared even if removal failed. A nudge or cleared mark does not measure whether the model saw, followed, or benefited from it.

**Rule and source:** `SHELL_FAIL_MIN = 3`, `COMMAND_REPEAT_MIN = 3`, and `REREAD_MIN = 3` are in `src/domain/rules/nudges.ts`. `createNudgeTracker()` resets at run start; shell-failure counts reset on a successful shell call or a completed non-shell call, while repeat/read/edit counts use per-target keys that collapse whitespace and keep up to 80 characters. `NudgeEngine.observe()` and `NudgeEngine.settle()` in `src/infrastructure/opencode/nudges.ts` write the instruction and try to remove it at run end; removal errors are swallowed before the database marks the nudge removed. `options.nudges: false` disables the engine.

## Prompt mutations

**Label:** `Prompt Mutations`

**Hover:** Records changes to instructions, settings, model, agent, or connected-tool availability near a cache drop.

**Click:** A prompt mutation is a recorded change to instructions, configuration, model, agent, or MCP status (connected-tool availability) that may reshape the prompt. After a cache cliff (a sharp drop in reused prompt input), TokenTrail appends the nearest earlier recorded mutation within 10 minutes, if one exists. Review the change against the affected step; the timeline shows only the latest 12 recorded mutations. The association is a lead, not proof the mutation caused the cache drop.

**Rule and source:** `MutationKind` in `src/domain/entities/mutation.ts` includes `instructions`, `config`, `model`, `agent`, and `mcp`. `nearestMutationBefore()` in the same file selects the closest earlier mutation within `maxBeforeMs = 600_000` (10 minutes); `analyze()` in `src/domain/rules/smells.ts` attaches it to the first detected cache cliff. `renderMain()` in `src/presentation/pages/ui.ts` displays the last 12 recorded mutations.

## Git ROI snapshot

**Label:** `git: {count} file(s) touched at run end` (the count is filled in by the page).

**Hover:** Counts unique paths in the saved Git status when the run ended; it does not calculate return on investment.

**Click:** TokenTrail snapshots Git-reported file paths at a run-end event, but the current page shows only the count. The snapshot can be taken on idle, success, failure, or interruption; the database stores at most 100 paths while preserving the total unique-path count. Compare the count with the session before attributing changes. A path in the snapshot does not prove the session created or committed the change, and the dashboard does not calculate return on investment.

**Rule and source:** `GitRoiEngine.handle()` in `src/infrastructure/opencode/git-roi.ts` snapshots on `session.idle`, `session.execution.succeeded`, `session.execution.failed`, or `session.execution.interrupted`; when both directory values are present, it skips an event whose directory differs from the plugin instance's directory. It normalizes and deduplicates file names before recording them. `SqliteTraceRepository.recordVcsSnapshot()` in `src/infrastructure/db/sqlite-trace-repository.ts` stores `fileCount` and `files.slice(0, 100)`. `renderMain()` in `src/presentation/pages/ui.ts` labels the count `file(s) touched at run end`.

## Compaction marker

**Label:** `⇠ compaction — history rewritten, delta resets here`

**Hover:** History was rewritten here; estimates of earlier tool output stop carrying into the next segment.

**Click:** Compaction means OpenCode rewrites the session history; the waterfall separator marks where TokenTrail starts a new delta segment. Tool outputs from before the boundary stop contributing to the later-step estimate, and later outputs start a new estimate. The page draws a marker only between nonempty segments; compactions before the first or after the last recorded step may not appear, and several compactions before the next step may appear as one boundary. Use the marker to read delta values within the right segment. It does not show which history survived or how many billed tokens the rewrite saved.

**Rule and source:** `splitSegments()` in `src/domain/rules/delta.ts` starts a new segment when a compaction sequence comes before a later turn; `computeDelta()` calculates carry estimates within each segment. `waterfall()` in `src/presentation/pages/ui.ts` draws `⇠ compaction — history rewritten, delta resets here` between rendered segments.

## Session state and success

**Label:** `success` (the row shows `—` when the outcome is unknown).

**Hover:** An em dash means this routing row has no completed success-or-failure outcomes to score.

**Click:** The current page has no separate complete/in-progress badge; `success` is a routing-row percentage. It counts only sessions with a recorded successful or failed outcome; in-progress and interrupted sessions are excluded. The UI shows `—` when no session in that row has either outcome, meaning unknown rather than no successes. Check individual sessions before comparing the percentage, because a displayed rate can omit unfinished work. It does not predict how those sessions will end.

**Rule and source:** `routingTable()` in `src/domain/rules/routing.ts` defines settled sessions as those with `outcome === "succeeded"` or `outcome === "failed"`; it leaves `successRate` undefined when no such session exists. `renderOverview()` in `src/presentation/pages/ui.ts` prints `—` when `successRate` is undefined. `Run` in `src/domain/entities/trace.ts` allows `started`, `succeeded`, `failed`, and `interrupted`; `OpencodeV2Ingestion` in `src/infrastructure/opencode/ingestion.ts` does not record `session.idle` as a run outcome.

## Empty states

**Labels:** `no steps recorded`; `no data`; `no repeated habits yet`; `none detected — clean run`; `no sizable tool outputs`; `no carried tool outputs in the current window`; `none — the agent stayed out of trouble (or nudges are disabled via options.nudges=false)`; `no instruction/config/model/mcp changes recorded in this session`; `no traces yet — run an opencode session with the plugin loaded`.

**Hover:** An empty panel has no rows to show; check the panel before reading the blank as zero activity.

**Click:** `no steps recorded`: no waterfall steps; `no data`: no routing rows; `no repeated habits yet`: no clusters (one finding creates one). `none detected — clean run`: no smell fired; `no sizable tool outputs`: no polluters; `no carried tool outputs in the current window`: no prior output to attribute. No nudge row may mean nudges are disabled or no threshold fired. `no instruction/config/model/mcp changes recorded in this session`: no mutation was logged; other changes may be unrecorded. `no traces yet — run an opencode session with the plugin loaded`: no sessions are listed. This list is not exhaustive; project, loading, and error placeholders are omitted.

**Rule and source:** `waterfall()`, `renderMain()`, `renderOverview()`, `applyRoute()`, and `renderSidebar()` in `src/presentation/pages/ui.ts` render these strings when their step, smell, polluter, blame, nudge, mutation, routing, trap, or session lists are empty. `resolvePairing()` in `src/domain/rules/routing.ts` drops sessions without a model; `clusterTraps()` in `src/domain/rules/traps.ts` creates a cluster for any smell finding. `BuildOverviewUseCase.execute()` in `src/application/use-cases/overview.ts` analyzes at most 60 recent sessions; `SqliteTraceRepository.listSessions()` in `src/infrastructure/db/sqlite-trace-repository.ts` returns at most 500, and `renderOverview()` in `src/presentation/pages/ui.ts` displays 24 heatmap cells.

## Proposed metrics terms

### Rule marker

**Label:** `rule marker` (not built)

**Hover:** A proposed user-recorded time when project guidance is said to take effect; not built yet.

**Click:** Not built. The proposal defines a rule marker as a user-entered label and time for when a project instruction is said to take effect. It would let the metrics view compare sessions on either side of that declaration. A marker would not record a file change or prove a session loaded the instruction. Use it as a declared boundary, not evidence that the rule caused later results.

**Rule and source:** No current code rule produces a marker. The proposed `rule_markers` table stores a directory, `rule_label`, and `marked_at` in `docs/proposal-metrics-over-time.md`; `rule_markers` is not in the current `SCHEMA` in `src/infrastructure/db/sqlite-trace-repository.ts`.

### Before/after cohort

**Label:** `before/after cohort` (not built)

**Hover:** A proposed group of sessions with a recorded end, from before or after a user-declared rule time; not built yet.

**Click:** Not built. A cohort is a set of sessions selected on one side of a rule marker, a user-declared time for when project instruction is said to take effect. The proposal includes sessions with a recorded run-end status and no start-time anomaly (a first step earlier than the stored observation time). Before includes sessions first observed before the marker and inactive before it; after includes sessions first observed at or after the marker and inactive before the next marker or query time. Tool-only or compaction-only activity after a marker may be missed because last activity is based on ended steps or the session row. The comparison is descriptive and cannot prove the marker caused a difference.

**Rule and source:** No current code rule builds cohorts. `docs/proposal-metrics-over-time.md` proposes complete, non-anomalous sessions within the preceding marker window or retained-history start, with `last_activity_at < marked_at` for the before group and `first_observed_at >= marked_at` plus activity before the next marker or query time for the after group. `SqliteTraceRepository.listSessions()` in `src/infrastructure/db/sqlite-trace-repository.ts` defines last activity as `COALESCE(MAX(turns.time_ended), sessions.time_updated)`, so tool and compaction timestamps are not included separately. The proposal's complete-session definition includes `succeeded`, `failed`, `interrupted`, and `idle`; current ingestion does not record `session.idle` as a run status.

### First observed activity

**Label:** `first observed activity` (not built as a metrics chart)

**Hover:** The proposed chart uses a stored observation time, not a verified session start; the chart is not built yet.

**Click:** Not built as a metrics-chart axis. The proposal would label the time TokenTrail first stored the session `first observed activity`; that time is not necessarily when the session started. A first step earlier than the stored observation time would be flagged as an anomaly and excluded from proposed before/after groups around a user-declared rule-change time. A session first seen after installation may still land on the wrong side of that time if no earlier event was stored. Treat the timestamp as first observed activity, not a verified start time.

**Rule and source:** No current chart uses this label. `docs/proposal-metrics-over-time.md` proposes `sessions.time_created` as the chart time and calls it `first observed activity`; `SqliteTraceRepository.upsertSession()` in `src/infrastructure/db/sqlite-trace-repository.ts` does not update `time_created` on conflict, and `OpencodeV2Ingestion.sessionOutcome()` in `src/infrastructure/opencode/ingestion.ts` may create the session row from a later event.

## Copy map

```js
{
  "context_bomb": {
    "label": "context_bomb",
    "tooltip": "A finished tool call returned enough text that later steps may count it again as input.",
    "explain": "A Context Bomb marks a finished tool call whose saved text estimates above 8,000 tokens. The estimate divides stored characters by four and rounds up; a later step before the session history is rewritten can count the output again as input. Narrow the command or ask for a smaller excerpt before returning large text. Stored tool output is capped at 80,000 characters, so the estimate has a ceiling of 20,000 tokens; outputs above 15,000 estimated tokens are high severity. It does not show the provider's exact token count or the exact cost of the later inputs."
  },
  "thrash_loop": {
    "label": "thrash_loop",
    "tooltip": "Three consecutive shell calls all failed, or the same command repeated three times; inspect the error before retrying.",
    "explain": "A Thrash loop marks at least three consecutive shell calls that all fail, or a run of shell calls in which the same command appears three times after whitespace is collapsed and only its first 60 characters are compared. A failure is a failed tool status or a non-zero exit code found in output; a completed non-shell call ends the run. Only the maximal qualifying window is kept per uninterrupted shell run; a longer qualifying window replaces its earlier finding rather than adding one per group of three. Read the error and change the command or cap its output before retrying. The finding identifies repeated behavior, not the exact spend or whether any retry was useful."
  },
  "cache_cliff": {
    "label": "cache_cliff",
    "tooltip": "Less input came from cached reuse; review recent prompt changes.",
    "explain": "A Cache Cliff marks the first qualifying step where the share of prompt input reused from cache falls by more than 50 percentage points from the previous qualifying step. A step qualifies only when uncached plus cached prompt input reaches 2,000 tokens. Check recent instruction, tool, model, or context changes and compare the affected step. The detector returns only the first qualifying drop per session. It does not prove that a prompt change caused the drop."
  },
  "tool_context_delta": {
    "label": "Top Context Polluters — tool output × turns it lingers",
    "tooltip": "A tool's saved text is estimated once, then counted again in each later step until the session history is rewritten.",
    "explain": "Tool Context Delta estimates each finished tool output from saved text, then multiplies it by later steps in the same segment (a run of steps split when OpenCode rewrites history in a compaction). Illustrative example: a tool returns a large file -> later steps keep it in their prompt -> the estimate accumulates once per step. Use the waterfall to find outputs that linger and narrow the command or request a shorter excerpt. The list shows the 12 largest estimated totals, with a dollar estimate only when a model price is known. Stored output is capped at 80,000 characters, so estimates can undercount large results and are not provider token counts."
  },
  "polluter": {
    "label": "est {outputTokens} tokens × {lingerTurns} later steps",
    "tooltip": "This row ranks one finished tool output by its estimated size multiplied by the later steps that still carry it.",
    "explain": "Each row is one finished tool output ranked by estimated cumulative billed input. Read `est output tokens × later steps` as the size estimate times how many later steps carry it before a compaction rewrites session history. The right-hand value is an estimated token total; a dollar figure appears only when the model price is known. Use the largest rows to narrow noisy outputs. This is a model of repeated input, not an exact provider bill, and the stored-text cap can change the ranking."
  },
  "wasted_burn": {
    "label": "wasted burn",
    "tooltip": "Spend after a committed revert is counted as the cost of steps rolled back from session history.",
    "explain": "Wasted burn sums turn costs after the latest committed revert target, the message history returned to. Staged reverts are ignored; a missing target yields zero, and auxiliary/compaction costs are excluded. Review the revert boundary before treating it as avoidable. When no positive rolled-back cost is found, the tile shows `—`. Turn costs may be reported or estimated from stored tokens and model prices; estimates are not comparable across sessions if only one provider reports cache-write tokens, which the estimator bills but the turns table stores only in `tokens_json`. The figure is not an invoice and does not prove all later work was unnecessary or capture every undone effect."
  },
  "aux_compaction": {
    "label": "aux + compaction",
    "tooltip": "Adds recorded auxiliary usage and history-rewrite cost to the session's model-step cost.",
    "explain": "Session cost adds turn cost, auxiliary usage outside regular steps (such as title generation), and compaction cost (history-rewrite cost). The `aux + compaction` tile groups the latter two; reported costs are kept, and missing costs may be estimated from stored tokens and model prices. Check this amount alongside turn cost when comparing sessions. Estimated costs are not comparable across sessions if the provider reports cache-write tokens for one session but not the other; the estimator bills them, but the turns table stores them only inside `tokens_json`. A zero does not prove no auxiliary work occurred if the trace had no reported cost and no price was available."
  },
  "subagent": {
    "label": "subagent of <parent session ID prefix>…",
    "tooltip": "This session is linked to a parent; its cost remains separate from the parent's cost.",
    "explain": "A subagent session is a child session linked to a parent; the sidebar nests it under the parent. TokenTrail sums each session's own turns, auxiliary usage, and compaction cost, so the parent's displayed cost does not include child cost. Open both sessions when checking total spend; the dashboard does not show a combined parent-task total. The link proves a stored parent-child relationship, not that the child succeeded or that its work was accepted."
  },
  "trap_cluster": {
    "label": "Recurring Token Traps — same expensive habit, many sessions",
    "tooltip": "Groups the same kind of recorded problem across sessions and separates finding counts from session counts.",
    "explain": "A trap cluster groups findings with the same smell kind and recorded pattern, called a signature, across the analyzed sessions. The `times` column (`occurrences`) counts each finding; `sessions` counts distinct session IDs, and `totalSessionCost` adds each distinct session's cost once, though the current page does not display that field. Signatures are shortened from tool or command evidence, and every cache cliff (a drop in cached input reuse) uses one shared signature, so a match need not mean identical full inputs. Inspect the examples before changing a rule; the repository list is capped at 500 sessions, and the overview clusters only its 60 most recent rows, not all stored history."
  },
  "routing_price_note": {
    "label": "▲ price per token is {ratio}x this agent's cheapest paid tier",
    "tooltip": "The row's observed spend per million prompt tokens is high compared with the same agent's cheapest paid pairing.",
    "explain": "A routing row groups whole sessions by the agent and model used on each session's latest step. The price note fires when observed session spend per million billed prompt tokens (uncached plus cached input) exceeds 3x that agent's cheapest paid pairing. Compare it with the context note before changing models; free or zero-cost pairings never set the price baseline. A session that switched models is assigned to its latest pairing, so this is not a per-step price history or a quality score."
  },
  "routing_context_note": {
    "label": "▲ cost here is driven by context ({rowTokens} tokens per step against {medianTokens} typical), not by price",
    "tooltip": "This row sends much more model input per step than the typical row for this agent.",
    "explain": "A routing row groups whole sessions by the agent and model used on each session's latest step. The context note fires when the row's average billed prompt tokens per step are above twice the median, the middle value among that agent's rows. Billed prompt tokens combine uncached and cached input. Check whether the extra context is needed before changing models; the price note separately compares observed spend per million prompt tokens. A session that switched models is assigned to its latest pairing, and a high context count does not prove the extra input was unnecessary."
  },
  "smell_heatmap": {
    "label": "Smell Heatmap — recent sessions",
    "tooltip": "Each cell marks which problem types appeared in one displayed recent session.",
    "explain": "Each cell is one session, and each dot marks a distinct smell kind found in that session; dot color identifies Context Bomb, Thrash Loop, or Cache Cliff. The overview analyzes up to 60 recent sessions, and the page renders only the first 24 cells. Open a cell to inspect the session's finding. The heatmap shows presence, not severity, finding count, or all stored history."
  },
  "context_blame": {
    "label": "Context Blame — last 9 steps",
    "tooltip": "Estimates how much of recent model input came from earlier tool outputs.",
    "explain": "Context Blame estimates how much billed prompt input in the last 9 steps of the last compaction segment, the steps after the most recent history rewrite if there was one, can be traced to earlier tool outputs. Each output estimate is multiplied by the later window steps that still carry it; the denominator includes cached and uncached input. Use the largest origin to find output worth shortening or replacing. If the segment has fewer than 9 steps, the available steps form the window; stored output is capped at 80,000 characters, which caps its size estimate too. The page lists only the 12 largest estimated origins. The share is an estimate, not proof the output caused the billed input or could have been removed."
  },
  "nudge": {
    "label": "Live Nudges",
    "tooltip": "TokenTrail adds a short instruction after a watched tool-use pattern for the next model step.",
    "explain": "A nudge is a temporary session instruction written after a watched tool pattern and made available at the next step boundary. It fires after 3 consecutive shell failures, 3 uses of the same shortened command, or 3 reads or edits of the same target during one run; repeat, read, and edit counters are tracked per target, not as consecutive sequences. Read the nudge and decide whether to change the next command; an empty list can also mean nudges are disabled. At run end, TokenTrail attempts to remove the instruction and marks it cleared even if removal failed. A nudge or cleared mark does not measure whether the model saw, followed, or benefited from it."
  },
  "mutation": {
    "label": "Prompt Mutations",
    "tooltip": "Records changes to instructions, settings, model, agent, or connected-tool availability near a cache drop.",
    "explain": "A prompt mutation is a recorded change to instructions, configuration, model, agent, or MCP status (connected-tool availability) that may reshape the prompt. After a cache cliff (a sharp drop in reused prompt input), TokenTrail appends the nearest earlier recorded mutation within 10 minutes, if one exists. Review the change against the affected step; the timeline shows only the latest 12 recorded mutations. The association is a lead, not proof the mutation caused the cache drop."
  },
  "git_roi": {
    "label": "git: {count} file(s) touched at run end",
    "tooltip": "Counts unique paths in the saved Git status when the run ended; it does not calculate return on investment.",
    "explain": "TokenTrail snapshots Git-reported file paths at a run-end event, but the current page shows only the count. The snapshot can be taken on idle, success, failure, or interruption; the database stores at most 100 paths while preserving the total unique-path count. Compare the count with the session before attributing changes. A path in the snapshot does not prove the session created or committed the change, and the dashboard does not calculate return on investment."
  },
  "compaction": {
    "label": "⇠ compaction — history rewritten, delta resets here",
    "tooltip": "History was rewritten here; estimates of earlier tool output stop carrying into the next segment.",
    "explain": "Compaction means OpenCode rewrites the session history; the waterfall separator marks where TokenTrail starts a new delta segment. Tool outputs from before the boundary stop contributing to the later-step estimate, and later outputs start a new estimate. The page draws a marker only between nonempty segments; compactions before the first or after the last recorded step may not appear, and several compactions before the next step may appear as one boundary. Use the marker to read delta values within the right segment. It does not show which history survived or how many billed tokens the rewrite saved."
  },
  "session_state": {
    "label": "success",
    "tooltip": "An em dash means this routing row has no completed success-or-failure outcomes to score.",
    "explain": "The current page has no separate complete/in-progress badge; `success` is a routing-row percentage. It counts only sessions with a recorded successful or failed outcome; in-progress and interrupted sessions are excluded. The UI shows `—` when no session in that row has either outcome, meaning unknown rather than no successes. Check individual sessions before comparing the percentage, because a displayed rate can omit unfinished work. It does not predict how those sessions will end."
  },
  "empty_state": {
    "label": "no steps recorded / no data / no repeated habits yet / none detected — clean run / no sizable tool outputs / no carried tool outputs in the current window / none — the agent stayed out of trouble (or nudges are disabled via options.nudges=false) / no instruction/config/model/mcp changes recorded in this session / no traces yet — run an opencode session with the plugin loaded",
    "tooltip": "An empty panel has no rows to show; check the panel before reading the blank as zero activity.",
    "explain": "`no steps recorded`: no waterfall steps; `no data`: no routing rows; `no repeated habits yet`: no clusters (one finding creates one). `none detected — clean run`: no smell fired; `no sizable tool outputs`: no polluters; `no carried tool outputs in the current window`: no prior output to attribute. No nudge row may mean nudges are disabled or no threshold fired. `no instruction/config/model/mcp changes recorded in this session`: no mutation was logged; other changes may be unrecorded. `no traces yet — run an opencode session with the plugin loaded`: no sessions are listed. This list is not exhaustive; project, loading, and error placeholders are omitted."
  },
  "rule_marker": {
    "label": "rule marker",
    "tooltip": "A proposed user-recorded time when project guidance is said to take effect; not built yet.",
    "explain": "Not built. The proposal defines a rule marker as a user-entered label and time for when a project instruction is said to take effect. It would let the metrics view compare sessions on either side of that declaration. A marker would not record a file change or prove a session loaded the instruction. Use it as a declared boundary, not evidence that the rule caused later results."
  },
  "cohort": {
    "label": "before/after cohort",
    "tooltip": "A proposed group of sessions with a recorded end, from before or after a user-declared rule time; not built yet.",
    "explain": "Not built. A cohort is a set of sessions selected on one side of a rule marker, a user-declared time for when project instruction is said to take effect. The proposal includes sessions with a recorded run-end status and no start-time anomaly (a first step earlier than the stored observation time). Before includes sessions first observed before the marker and inactive before it; after includes sessions first observed at or after the marker and inactive before the next marker or query time. Tool-only or compaction-only activity after a marker may be missed because last activity is based on ended steps or the session row. The comparison is descriptive and cannot prove the marker caused a difference."
  },
  "first_observed": {
    "label": "first observed activity",
    "tooltip": "The proposed chart uses a stored observation time, not a verified session start; the chart is not built yet.",
    "explain": "Not built as a metrics-chart axis. The proposal would label the time TokenTrail first stored the session `first observed activity`; that time is not necessarily when the session started. A first step earlier than the stored observation time would be flagged as an anomaly and excluded from proposed before/after groups around a user-declared rule-change time. A session first seen after installation may still land on the wrong side of that time if no earlier event was stored. Treat the timestamp as first observed activity, not a verified start time."
  }
}
```
