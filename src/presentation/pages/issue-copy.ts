// The issue-explainer copy: one short hover tip and one longer
// explanation for every label the dashboard shows.
//
// The source of truth is docs/issue-explainer-copy.md. The page is one
// template string with an inline script, so it cannot import a module: the
// copy is embedded in the script as JSON. The test in test/ui.test.ts parses
// the sheet's copy map and the embedded JSON and asserts they are the same
// object, so a rule change has to update the sheet in the same pull request.
//
// The three metrics entries (rule_marker, cohort, first_observed) belong to
// the metrics view: the marker control, the before/after card and the
// x-axis label.

export type IssueEntry = {
  /** The label the page shows, or the canonical name of the concept. */
  label: string
  /** One sentence, shown next to the pointer. */
  tooltip: string
  /** The longer explanation, shown in the panel. */
  explain: string
}

export const ISSUE_COPY: Record<string, IssueEntry> = {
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
    "routing_attribution": {
      "label": "whole-session attribution",
      "tooltip": "The routing table charges a whole session to the pair of its latest turn.",
      "explain": "This table groups whole sessions by the agent and model of each session's latest turn, and bills the session's entire cost to that pair. A session that switched models mid-run is therefore charged entirely to the model it ended on, and its earlier turns' spend disappears from this table. The per-turn series next to it attributes the same money differently, turn by turn. Neither table is a quality measure, a price comparison, or a tier taxonomy: they are two ways of grouping observed spend, and a session can appear on one row in one table and on two rows in the other. This table's total is the live figure: it is the sum of the stored turn cost of the sessions in scope, including the turns of a session that is still running."
    },
    "per_turn_attribution": {
      "label": "per-turn attribution",
      "tooltip": "Each turn's cost is billed to the pair that turn ran on, so a session that switched models appears on more than one row.",
      "explain": "This series bills every turn's own cost to the agent, provider and model that turn actually ran on, so the spend of a session that switched models is split across the pairs it used rather than charged to the one it ended on. It is the honest long-term fix for the routing table's attribution: the two views can disagree about which pair a session's cost belongs to, and the disagreement is the point. They can also differ in total, for a second reason. This series is built from the stored per-turn pair rows, and a session's rows exist only once its metric snapshot has been computed: a run still in progress contributes only the turns recorded before its last snapshot, and a session recorded before the metrics feature existed contributes nothing until the next backfill. Its total is therefore the sum of the pair rows that exist, which can be lower than the routing table's live total, and the gap grows while a session runs. The share column is the pair's share of that total, and it is unknown rather than zero when the total is zero. It is not a per-step price history and it says nothing about which model is better."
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
      "label": "no steps recorded / no data / no per-turn spend recorded yet / no repeated habits yet / none detected — clean run / no sizable tool outputs / no carried tool outputs in the current window / none — the agent stayed out of trouble (or nudges are disabled via options.nudges=false) / no instruction/config/model/mcp changes recorded in this session / no traces yet — run an opencode session with the plugin loaded / no revert history",
      "tooltip": "An empty panel has no rows to show; check the panel before reading the blank as zero activity.",
      "explain": "`no steps recorded`: no waterfall steps; `no data`: no routing rows; `no per-turn spend recorded yet`: no stored per-turn pair rows for the sessions in scope, which happens before the metric snapshots have been computed; `no repeated habits yet`: no clusters (one finding creates one). `none detected — clean run`: no smell fired; `no sizable tool outputs`: no polluters; `no carried tool outputs in the current window`: no prior output to attribute. No nudge row may mean nudges are disabled or no threshold fired. `no instruction/config/model/mcp changes recorded in this session`: no mutation was logged; other changes may be unrecorded. `no traces yet — run an opencode session with the plugin loaded`: no sessions are listed. `no revert history`: no committed revert was recorded for the sessions in scope, so there is no reverted spend to show; it does not mean no work was ever wasted, because the database holds no revert rows until OpenCode reports one. This list is not exhaustive; project, loading, and error placeholders are omitted."
    },
    "rule_marker": {
      "label": "rule marker",
      "tooltip": "A time you declare as the point where project guidance took effect; it is not proof the rule was loaded.",
      "explain": "A rule marker records a label and the server's timestamp for the moment you say a project instruction took effect. The metrics view's \"record marker\" button sends the raw project directory and your label; the server stamps the time and stores the pair, and the marker then appears in the view's marker list and as a dashed line across every chart. It is your declaration: TokenTrail does not read the guidance file, check a diff, or record whether a session loaded the rule. Use it as a boundary to compare sessions on either side of it, not as evidence that the rule caused later results. A marker belongs to one project directory, and its label is free text you write."
    },
    "cohort": {
      "label": "before/after cohort",
      "tooltip": "The sessions on one side of a rule marker; the comparison describes them and does not explain them.",
      "explain": "A cohort is the set of sessions on one side of a rule marker. The before cohort holds complete sessions first observed before the marker and inactive before it; the after cohort holds complete sessions first observed at or after the marker and inactive before the next marker or the query time. A session whose activity crosses the marker, or whose first step predates the stored observation time, is left out of both cohorts; on the charts those sessions are drawn as muted points and are not counted. Each mean carries the number of sessions it was computed from, and a cohort with no eligible session has no mean and no delta. The card is labelled \"descriptive only\": the comparison describes these sessions, and it cannot prove the marker caused a difference. The two excluded counts are scoped differently: the card's anomaly count covers only the sessions inside that marker's own windows, while the scope line above the charts counts every anomalous complete session in the project directory."
    },
    "first_observed": {
      "label": "first observed activity",
      "tooltip": "The time TokenTrail first stored the session, not a verified session start.",
      "explain": "The chart's x-axis is `first observed activity`: the moment TokenTrail first stored the session, which is not necessarily when the session started. At session granularity the charts put one dot per session in that order, and the first and last date sit under the axis; at day or week granularity one dot stands for one UTC day or week of first observed activity, on a date axis, and the date under the axis is the UTC date the bucket is keyed by. A first step earlier than the stored observation time is flagged as a start-time anomaly, drawn as a warning dot, and left out of the before/after cohorts. A session first seen after installation can still land on the wrong side of a marker if no earlier event was stored. Read the axis as first observed activity, never as session start."
    },
    "granularity": {
      "label": "granularity",
      "tooltip": "What one dot on the charts stands for: one session, one UTC day, or one UTC week.",
      "explain": "The granularity control chooses what one dot on each chart stands for. `session` draws one dot per stored session, in the order the sessions were first observed, and the axis is an ordered list of sessions rather than a time scale: the stored history spans a day or two, so a time-proportional axis would stack every dot on the same pixel. `day` draws one dot per UTC calendar day, and `week` one dot per UTC week starting on Monday; both use a real date axis. A day or week bucket groups the sessions first observed in it and sums their counts and tokens. The bucket's cost is a mean over the sessions whose cost is resolved, and the page reports how many sessions were left out because their cost was unresolved. A bucket also counts the sessions of that bucket that were left out because they are incomplete, and the bucket table shows that count per bucket; the scope line above the charts shows the project's own incomplete count. The buckets are computed in UTC, so two readers of the same series see the same buckets, and the date under the axis is the UTC date the bucket is keyed by: the day for a daily bucket, the Monday for a weekly one. That date can be a day earlier than the reader's own clock shows, and it is the same date the bucket table below the charts lists."
    },
    "blame_share": {
      "label": "top-origin share of billed input",
      "tooltip": "An estimate of how much of the last 9 steps' billed input traces back to one earlier tool output.",
      "explain": "This chart plots the largest Context Blame share of each session or bucket. The share is an estimate over the last 9 steps of the current context segment, the steps after the most recent history rewrite if there was one: each tool output's saved text is estimated at a quarter of its character count and multiplied by the later steps that still carry it, and the denominator is the billed prompt input (uncached plus cached) of that window. It is not a lifetime bill and not the session's whole spend: only the current segment's last 9 steps are counted. The estimate is capped by the 80,000-character stored-output limit, so a tool that returned more text than that is undercounted. A session with no eligible billed input has no share, and the chart draws it as unavailable rather than as zero. The share says where recent input came from; it does not say the output was unnecessary."
    },
    "nudge_count": {
      "label": "nudge count",
      "tooltip": "How many live nudges the session recorded; unavailable when nudges were off or their setting is unknown.",
      "explain": "A nudge is a short instruction TokenTrail injected after a watched tool-use pattern. This chart counts the nudge rows of each session, or of each day or week bucket. The count is unavailable, not zero, when the scope's runs had nudges disabled, when the setting differed between runs, or when no run recorded its setting: an empty nudge table then means \"nudges were off\", not \"the agent never needed one\". A nudge is not a success: the count says how often the threshold fired, not whether the model followed the instruction or the instruction helped. The removal attempt at the end of a run is recorded whether or not it succeeded."
    },
    "reverted_burn": {
      "label": "reverted / wasted burn",
      "tooltip": "The turn cost of the steps a committed revert rolled back; empty until a revert exists.",
      "explain": "This chart plots the turn cost of the steps after the latest committed revert's target, the message history the revert restored. Staged reverts are ignored, and the figure is turn cost only: auxiliary and compaction cost are excluded. Until a revert row exists in scope the chart shows `no revert history` instead of a line at zero: a flat zero would read as evidence that no work was ever wasted, and the database records no reverts at all until OpenCode reports one. A revert whose target message is missing from the turns yields zero under the existing rule, so a zero can also mean \"the target was not found\"."
    },
    "trap_frequency": {
      "label": "recurring-trap frequency",
      "tooltip": "How many distinct sessions and how many findings share one trap signature.",
      "explain": "A trap signature is the recorded pattern behind a finding: a repeated shell command, a tool that returned a large output, or the single shared signature every cache cliff uses. This chart groups the scope by signature and reports two numbers for each: the number of distinct sessions that hit it, and the number of findings. The two are different questions: one session can hit the same signature many times, and every cache cliff collapses into one signature, so a large finding count on that row can still be a single kind of problem. The signature is shortened from tool or command evidence, so a match does not mean the inputs were identical."
    },
    "spend_share": {
      "label": "spend share by agent/model pair",
      "tooltip": "Each turn's cost billed to the pair that turn ran on, as a share of the scope's turn cost.",
      "explain": "This chart groups spend by the agent, provider and model each turn actually ran on, and plots each pair's share of the scope's turn cost. It is a per-turn attribution: a session that switched models appears on more than one pair, and its spend is split across the pairs it used. The across-sessions routing table is the other attribution and bills a whole session to the pair of its latest turn, so the two views can disagree and can even have different totals. Neither is a quality measure, a price comparison, or a tier taxonomy. A pair's share is unknown rather than zero when the scope has no turn cost at all, and it is a share of what was recorded, not a whole-project bill."
    },
    "flame_composition": {
      "label": "per-step token composition",
      "tooltip": "One band per step, split into cached input, uncached input and output plus reasoning.",
      "explain": "This chart is a per-step token composition, not a call-stack flame graph. Each horizontal band is one stored step of the session, and its width is proportional to that step's tokens. The band is split into three parts: cached input, uncached input, and output plus reasoning. It answers two questions at once: how much of each step's prompt was reused from the provider's cache, and where the output spikes are. The numbers come from the stored per-turn token counts, so they are the provider's reported usage, not estimates; cache-write tokens are not a stored column and are not drawn. The chart draws the 200 most recent steps of the session: a longer session leaves the earlier steps out and counts them under the chart, so the drawing area keeps a fixed height and a long session draws thin bands instead of a taller chart. The scale is over the steps that are drawn. A step with no recorded tokens is drawn as a hairline rather than as zero width. Nothing here is a call stack: the bands are steps, in order, not nested frames."
    }
  }
