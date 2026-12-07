// The issue-explainer copy: one short hover tip and one longer
// explanation for every label the dashboard shows.
//
// The source of truth is docs/issue-explainer-copy.md. The page is one
// template string with an inline script, so it cannot import a module: the
// copy is embedded in the script as JSON. The test in test/ui.test.ts parses
// the sheet's copy map and the embedded JSON and asserts they are the same
// object, so a rule change has to update the sheet in the same pull request.
//
// The three proposed-metrics entries (rule_marker, cohort, first_observed)
// describe a dashboard that does not exist yet. They stay in the sheet and
// are not wired to a label on this page.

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
