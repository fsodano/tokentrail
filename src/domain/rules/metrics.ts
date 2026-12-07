// Metrics-over-time rules: pure functions that turn a stored trace into the
// measures of one session snapshot. No repository, runtime or storage access
// lives here — the application layer supplies the rows.
//
// Every derivation follows docs/proposal-metrics-over-time.md section 3
// ("Metric catalogue") and section 4 ("Data model"):

//   - "first observed activity" is `sessions.time_created`, not a session start
//   - a missing cache-write value is reported, never treated as zero
//   - a session with no turns has no token denominator: unavailable, not zero
//   - the cached-input ratio is cached / (input + cached), null on a zero
//     denominator
//   - the smell counts re-run the existing deterministic rules
//   - `nudgesEnabled` is true/false only when every run agrees

import type { RunRecord } from "../entities/metrics.ts"
import { METRIC_DEFINITION_VERSION, isTerminalRunStatus } from "../entities/metrics.ts"
import type { Compaction, ToolCall, Turn } from "../entities/trace.ts"
import { computeBlame } from "./blame.ts"
import { findCacheCliffs, findContextBombs, findThrashLoops } from "./smells.ts"
import { clusterTraps, type SessionSmells } from "./traps.ts"

export const CACHED_INPUT_RATIO_LABEL = "cached / (input + cached)"

/** The rows one session's measures are computed from. */
export type MetricInputs = {
  sessionID: string
  projectID?: string
  directory?: string
  parentID?: string
  /** `sessions.time_created`: the first event time that upserted the row. */
  firstObservedAt: number
  /** `sessions.time_updated`: the fallback for last activity. */
  timeUpdated: number
  turns: Turn[]
  toolCalls: ToolCall[]
  compactions: Compaction[]
  auxCost: number
  runs: RunRecord[]
  /** Nudge rows of this session, in time order. */
  nudges: { time: number; kind: string; text: string; removedAt?: number }[]
  /** Committed reverts of this session. */
  reverts: { kind: string; time: number; toMessageID?: string }[]
  computedAt: number
  definitionVersion?: string
}

/**
 * The cache-write tokens of one turn, read from its `tokens_json`.
 *
 * `cacheWrite` is not a turn column: it lives inside the stored JSON only.
 * A turn whose JSON has no parseable cache-write value is *missing* one, and
 * a missing value is never read as zero.
 */
export type CacheWriteReading = {
  tokens: number
  missing: boolean
}

export function readCacheWrite(tokensJSON: string | undefined): CacheWriteReading {
  if (!tokensJSON) return { tokens: 0, missing: true }
  let parsed: unknown
  try {
    parsed = JSON.parse(tokensJSON)
  } catch {
    return { tokens: 0, missing: true }
  }
  if (typeof parsed !== "object" || parsed === null) return { tokens: 0, missing: true }
  const record = parsed as Record<string, unknown>
  const value = record.cacheWrite
  if (typeof value !== "number" || !Number.isFinite(value)) return { tokens: 0, missing: true }
  return { tokens: value, missing: false }
}

/**
 * The latest run of a session, by `run_order` when available and by time then
 * rowid-equivalent order otherwise.
 *
 * Legacy rows have no `run_order`: they are ordered by time, and two rows with
 * the same millisecond cannot be told apart. Such a session is treated as
 * incomplete rather than guessed at.
 */
export type LatestRun = {
  status: string
  /** False when the order of the latest rows could not be established. */
  orderKnown: boolean
}

export function latestRun(runs: RunRecord[]): LatestRun | undefined {
  if (!runs.length) return undefined
  const withOrder = runs.filter((r) => r.runOrder !== undefined)
  if (withOrder.length) {
    const max = Math.max(...withOrder.map((r) => r.runOrder as number))
    const latest = withOrder.filter((r) => r.runOrder === max)
    if (latest.length > 1) return { status: latest[0]?.status ?? "started", orderKnown: false }
    const row = latest[0]
    if (!row) return undefined
    return { status: row.status, orderKnown: true }
  }
  // legacy rows: order by time; a tie between a start and an end row is
  // unresolvable, so the session stays incomplete.
  const maxTime = Math.max(...runs.map((r) => r.time))
  const tied = runs.filter((r) => r.time === maxTime)
  if (tied.length > 1) return { status: tied[0]?.status ?? "started", orderKnown: false }
  const row = tied[0]
  if (!row) return undefined
  return { status: row.status, orderKnown: true }
}

/**
 * Is this session complete?
 *
 * A session is complete when its latest known run row is terminal. `started`
 * is not terminal, and a session with no run rows at all is incomplete. A
 * legacy session whose latest rows share a millisecond cannot be ordered, so
 * it counts as incomplete until a new terminal event is observed.
 */
export function isSessionComplete(runs: RunRecord[]): boolean {
  const latest = latestRun(runs)
  if (!latest || !latest.orderKnown) return false
  return isTerminalRunStatus(latest.status)
}

/**
 * The effective nudge setting of a session: true or false only when every
 * observed run agrees and every setting is known. Mixed or unknown history is
 * null, because "disabled" and "no nudges" must not be confused.
 */
export function effectiveNudgesEnabled(runs: RunRecord[]): boolean | null {
  const known = runs.filter((r) => r.nudgesEnabled !== undefined)
  if (!known.length) return null
  if (known.length !== runs.length) return null
  const first = known[0]?.nudgesEnabled
  return known.every((r) => r.nudgesEnabled === first) ? (first ?? null) : null
}

/** The cached-input ratio: cached / (input + cached). Null on a zero denominator. */
export function cachedInputRatio(input: number, cached: number): number | null {
  const denominator = input + cached
  if (denominator <= 0) return null
  return cached / denominator
}

/** Chronological tool-call order for the consecutive-call smell rules. */
export function orderToolCalls(turns: Turn[], toolCalls: ToolCall[]): ToolCall[] {
  const seqByMessage = new Map<string, number>()
  for (const turn of turns) seqByMessage.set(turn.messageID, turn.seq)
  return [...toolCalls].sort((a, b) => {
    const as = seqByMessage.get(a.messageID) ?? Number.MAX_SAFE_INTEGER
    const bs = seqByMessage.get(b.messageID) ?? Number.MAX_SAFE_INTEGER
    if (as !== bs) return as - bs
    const at = a.timeCalled ?? 0
    const bt = b.timeCalled ?? 0
    if (at !== bt) return at - bt
    return a.toolID.localeCompare(b.toolID)
  })
}

/** Per-turn spend grouped by the agent/provider/model pair each turn ran on. */
export type SpendPair = {
  agent: string
  providerID: string
  modelID: string
  turnCost: number
  turnCount: number
}

/**
 * Spend per observed agent/model pair, attributed per turn.
 *
 * This differs from the overview's routing table, which bills a whole session
 * to the agent and model of its *latest* turn. A missing agent is "build" (to
 * match `routingTable()`); a missing provider or model is "unknown".
 */
export function spendByPair(turns: Turn[]): SpendPair[] {
  const groups = new Map<string, SpendPair>()
  for (const turn of turns) {
    const agent = turn.agent ?? "build"
    const providerID = turn.providerID ?? "unknown"
    const modelID = turn.modelID ?? "unknown"
    const key = `${agent}|${providerID}|${modelID}`
    const group = groups.get(key) ?? { agent, providerID, modelID, turnCost: 0, turnCount: 0 }
    group.turnCost += turn.cost
    group.turnCount += 1
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => b.turnCost - a.turnCost)
}

/** The trap signatures of one session: findings counted, sessions separate. */
export function trapSignatures(turns: Turn[], toolCalls: ToolCall[], cost: number): { kind: string; signature: string; occurrences: number }[] {
  const ordered = orderToolCalls(turns, toolCalls)
  const cliff = findCacheCliffs(turns)
  const smells: SessionSmells["smells"] = [
    ...findThrashLoops(ordered),
    ...findContextBombs(ordered),
    ...(cliff ? [cliff] : []),
  ]
  const clusters = clusterTraps([{ sessionID: "s", smells, cost }])
  return clusters.map((c) => ({ kind: c.kind, signature: c.signature, occurrences: c.occurrences }))
}

/** The measures one session snapshot carries, before persistence. */
export type SessionMeasures = {
  turnCount: number
  startTimeAnomaly: boolean
  isComplete: boolean
  nudgesEnabled: boolean | null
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
  /** Same-trigger recurrences; undefined until the structured keys arrive (slice 4). */
  nudgeRecurrenceCount?: number
  nudgeEligibleCount: number
  revertCount: number
  revertedCost: number
  firstTurnStartedAt?: number
  lastActivityAt: number
  computedAt: number
}

/**
 * Every measure of one session, derived from the stored rows.
 *
 * The snapshot is a full-session aggregate: it covers all the session's turns
 * and runs, so a resumed session's numbers grow.
 */
export function measureSession(inputs: MetricInputs): SessionMeasures {
  const turns = inputs.turns
  const orderedCalls = orderToolCalls(turns, inputs.toolCalls)

  const inputTokens = turns.reduce((s, t) => s + t.tokens.input, 0)
  const cachedTokens = turns.reduce((s, t) => s + t.tokens.cacheRead, 0)
  const outputTokens = turns.reduce((s, t) => s + t.tokens.output, 0)
  const reasoningTokens = turns.reduce((s, t) => s + t.tokens.reasoning, 0)
  const turnCost = turns.reduce((s, t) => s + t.cost, 0)
  const compactionCost = inputs.compactions.reduce((s, c) => s + (c.cost ?? 0), 0)

  // Cache-write tokens live only in the stored JSON: a turn without a
  // parseable value is counted as missing, never as zero.
  const cacheReadings = turns.map((t) => readCacheWrite(tokensJSONOf(t)))
  const cacheWriteMissingTurns = cacheReadings.filter((r) => r.missing).length
  const cacheWriteTokens = cacheReadings.reduce((s, r) => s + (r.missing ? 0 : r.tokens), 0)

  const zeroCostTokenTurns = turns.filter(
    (t) => t.cost === 0 && t.tokens.input + t.tokens.cacheRead + t.tokens.output + t.tokens.reasoning > 0,
  ).length

  const firstTurnStartedAt = turns.reduce<number | undefined>((earliest, t) => {
    if (t.timeStarted === undefined) return earliest
    if (earliest === undefined || t.timeStarted < earliest) return t.timeStarted
    return earliest
  }, undefined)

  // The activity definition is the one `listSessions()` uses, exactly:
  // COALESCE(MAX(turns.time_ended), sessions.time_updated).
  const lastTurnEnded = turns.reduce<number | undefined>((latest, t) => {
    if (t.timeEnded === undefined) return latest
    if (latest === undefined || t.timeEnded > latest) return t.timeEnded
    return latest
  }, undefined)
  const lastActivityAt = lastTurnEnded ?? inputs.timeUpdated

  // A first turn that predates the stored session time means the session was
  // first observed after it had already started. It is flagged, not hidden.
  const startTimeAnomaly = firstTurnStartedAt !== undefined && firstTurnStartedAt < inputs.firstObservedAt

  const bombs = findContextBombs(orderedCalls)
  const thrash = findThrashLoops(orderedCalls)
  const cliff = findCacheCliffs(turns)

  const blame = computeBlame(turns, orderedCalls, inputs.compactions)
  const top = blame.items[0]

  const committedReverts = inputs.reverts.filter((r) => r.kind === "committed")
  const lastRevert = committedReverts[committedReverts.length - 1]
  const order = turns.map((t) => t.messageID)
  const cut = lastRevert?.toMessageID ? order.indexOf(lastRevert.toMessageID) : -1
  const revertedCost = cut === -1 ? 0 : turns.slice(cut + 1).reduce((s, t) => s + t.cost, 0)

  // A nudge is eligible for recurrence replay when its end-event boundary is
  // known: `removed_at` records the end event's time.
  const eligibleNudges = inputs.nudges.filter((n) => n.removedAt !== undefined)

  return {
    turnCount: turns.length,
    startTimeAnomaly,
    isComplete: isSessionComplete(inputs.runs),
    nudgesEnabled: effectiveNudgesEnabled(inputs.runs),
    zeroCostTokenTurns,
    cacheWriteTokens,
    cacheWriteMissingTurns,
    turnCost,
    compactionCost,
    auxCost: inputs.auxCost,
    inputTokens,
    cachedTokens,
    outputTokens,
    reasoningTokens,
    contextBombCount: bombs.length,
    thrashLoopCount: thrash.length,
    cacheCliffCount: cliff ? 1 : 0,
    blameTopOriginName: top?.name,
    blameTopOriginSummary: top?.inputSummary,
    blameTopOriginShare: top ? Math.min(top.share, 1) : undefined,
    blameWindowSteps: blame.windowSteps,
    nudgeCount: inputs.nudges.length,
    // Recurrence replay needs the structured nudge keys, which arrive in
    // slice 4. Until then the count is unknown, not zero: a reported zero
    // would read as "the agent repeated itself never".
    nudgeRecurrenceCount: undefined,
    nudgeEligibleCount: eligibleNudges.length,    revertCount: committedReverts.length,
    revertedCost,
    firstTurnStartedAt,
    lastActivityAt,
    computedAt: inputs.computedAt,
  }
}

/** The definition version a fresh snapshot is stored with. */
export const currentDefinitionVersion = (): string => METRIC_DEFINITION_VERSION

/**
 * The token measures of a snapshot: the column-backed subtotal, plus the
 * cache-write-inclusive total only when every turn had a parseable value.
 */
export function tokenMeasures(snapshot: {
  turnCount: number
  inputTokens: number
  cachedTokens: number
  outputTokens: number
  reasoningTokens: number
  cacheWriteTokens: number
  cacheWriteMissingTurns: number
}): {
  input: number
  cached: number
  cacheWrite: number
  output: number
  reasoning: number
  columnBackedTurnTokens: number | null
  totalTurnTokens: number | null
  cacheWriteMissingTurns: number
} {
  const columnBackedTurnTokens =
    snapshot.inputTokens + snapshot.cachedTokens + snapshot.outputTokens + snapshot.reasoningTokens
  // A session with no turns has no token denominator: the measure is
  // unavailable, not zero. A zero would read as "the session used no
  // tokens", which is a claim about efficiency, not about missing data.
  if (snapshot.turnCount === 0) {
    return {
      input: 0,
      cached: 0,
      cacheWrite: 0,
      output: 0,
      reasoning: 0,
      columnBackedTurnTokens: null,
      totalTurnTokens: null,
      cacheWriteMissingTurns: 0,
    }
  }
  return {
    input: snapshot.inputTokens,
    cached: snapshot.cachedTokens,
    cacheWrite: snapshot.cacheWriteTokens,
    output: snapshot.outputTokens,
    reasoning: snapshot.reasoningTokens,
    columnBackedTurnTokens,
    totalTurnTokens:
      snapshot.cacheWriteMissingTurns > 0 ? null : columnBackedTurnTokens + snapshot.cacheWriteTokens,
    cacheWriteMissingTurns: snapshot.cacheWriteMissingTurns,
  }
}

/** The cached-input ratio of a snapshot, null when it has no token denominator. */
export function snapshotCachedInputRatio(snapshot: { inputTokens: number; cachedTokens: number }): number | null {
  return cachedInputRatio(snapshot.inputTokens, snapshot.cachedTokens)
}

/**
 * The stored JSON of a turn's token usage.
 *
 * Cache-write tokens have no column: they live only inside the stored JSON,
 * and the parsed `TokenUsage` reads a missing value as zero. The raw JSON is
 * what tells a missing field apart from a real zero.
 */
function tokensJSONOf(turn: Turn): string | undefined {
  if (turn.tokensJSON !== undefined) return turn.tokensJSON
  // A turn built without the raw JSON (a test fixture, an adapter that never
  // stored one) has no cache-write reading at all.
  return undefined
}
