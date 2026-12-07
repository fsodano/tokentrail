// Metrics-over-time domain types: the durable snapshot of one session's
// measures, the rule markers a user declares, and the child rows a snapshot
// owns. Runtime-agnostic — the same shapes the repository stores and the API
// returns.
//
// Naming follows docs/proposal-metrics-over-time.md: the x-axis source is
// "first observed activity" (`first_observed_at`), never "session start".

/**
 * The definition version a snapshot was computed with. Bumping it invalidates
 * every stored snapshot: formulas changed, so old and new rows must not be
 * mixed in one series.
 */
export const METRIC_DEFINITION_VERSION = "v1"

/** Run statuses that end a run. `started` is not one of them. */
export const TERMINAL_RUN_STATUSES = ["succeeded", "failed", "interrupted", "idle"] as const

export type TerminalRunStatus = (typeof TERMINAL_RUN_STATUSES)[number]

export const isTerminalRunStatus = (status: string): status is TerminalRunStatus =>
  (TERMINAL_RUN_STATUSES as readonly string[]).includes(status)

/** One stored run, as the snapshot sees it. */
export type RunRecord = {
  sessionID: string
  status: string
  time: number
  /** Monotonic per-session order, allocated through the event sequence. */
  runOrder?: number
  /** Whether live nudges were enabled for this run; unknown on legacy rows. */
  nudgesEnabled?: boolean
}

/** Token measures of a session, split into what is and is not known. */
export type TokenMeasures = {
  input: number
  cached: number
  /** Cache-write tokens parsed from `turns.tokens_json`; only valid when no turn was missing one. */
  cacheWrite: number
  output: number
  reasoning: number
  /** input + cached + output + reasoning: the column-backed subtotal. */
  columnBackedTurnTokens: number
  /** The subtotal plus cache-write, or null when a turn's cache-write value is unavailable. */
  totalTurnTokens: number | null
  /** Turns whose `tokens_json` had no parseable cache-write value. */
  cacheWriteMissingTurns: number
}

/** Context Blame, capped at 1, over the last compaction segment's last window. */
export type BlameMeasures = {
  topOrigin?: string
  topOriginSummary?: string
  topOriginShare?: number
  windowSteps: number
}

/** Nudge measures. `enabled` is null for mixed or unknown run settings. */
export type NudgeMeasures = {
  enabled: boolean | null
  count: number
  /** Nudges whose end-event boundary is known, so recurrence can be replayed. */
  eligible: number
  /** Same-trigger recurrences after a nudge: a detector proxy, not success. */
  sameTriggerRecurrences: number | null
}

/** Reverted-work measures. `wastedCost` is null until a revert row exists. */
export type RevertMeasures = {
  count: number
  wastedCost: number | null
}

/** The three deterministic smell counts. */
export type SmellCounts = {
  contextBombs: number
  thrashLoops: number
  cacheCliffs: number
}

/** One trap signature found in a session: findings counted, sessions separate. */
export type TrapSignatureRow = {
  sessionID: string
  kind: string
  signature: string
  occurrences: number
}

/** Per-turn spend for one agent/provider/model pair. */
export type SpendPairRow = {
  sessionID: string
  agent: string
  providerID: string
  modelID: string
  turnCost: number
  turnCount: number
}

/**
 * One snapshot per session: the full-session aggregate of every measure that
 * can be computed from the stored rows.
 *
 * A later run updates the same row. The snapshot is not a per-run delta, so a
 * resumed session changes its cumulative value after its first-observed
 * bucket was assigned.
 */
export type MetricSnapshot = {
  sessionID: string
  projectID?: string
  directory?: string
  parentID?: string
  /** First event time that created or upserted the session row: the x-axis source. */
  firstObservedAt: number
  /** Earliest non-null `turns.time_started`; null for a session with no turns. */
  firstTurnStartedAt?: number
  /** COALESCE(MAX(turns.time_ended), sessions.time_updated). */
  lastActivityAt: number
  /** When this snapshot was computed; costs can change after collection. */
  computedAt: number
  definitionVersion: string
  turnCount: number
  /** True when the first turn predates `firstObservedAt`. */
  startTimeAnomaly: boolean
  /** Derived from the highest-`run_order` run row's status. */
  isComplete: boolean
  /** True/false only when every observed run agrees; null for mixed or unknown. */
  nudgesEnabled: boolean | null
  /** Turns with tokens but no price: their cost is not resolved. */
  zeroCostTokenTurns: number
  cacheWriteTokens: number
  cacheWriteMissingTurns: number
  turnCost: number
  compactionCost: number
  auxCost: number
  inputTokens: number
  cachedTokens: number
  outputTokens: number
  reasoningTokens: number
  contextBombCount: number
  thrashLoopCount: number
  cacheCliffCount: number
  blameTopOriginName?: string
  blameTopOriginSummary?: string
  blameTopOriginShare?: number
  blameWindowSteps: number
  nudgeCount: number
  /** Same-trigger recurrences; null until the structured nudge keys arrive (slice 4). */
  nudgeRecurrenceCount: number | null
  nudgeEligibleCount: number
  revertCount: number
  revertedCost: number
}

/**
 * A user-declared rule marker: the time a project instruction became
 * effective. It is a declaration, not a file diff and not proof a session
 * loaded the rule.
 */
export type RuleMarker = {
  markerID: string
  /** The raw project directory, exactly as `sessions.directory` stores it. */
  directory: string
  ruleLabel: string
  /** Server timestamp, in milliseconds. */
  markedAt: number
}
