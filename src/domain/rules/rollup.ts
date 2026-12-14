// Daily and weekly rollups of the stored session snapshots.
//
// The rules follow docs/proposal-metrics-over-time.md section 4 ("Write and
// backfill behavior"):
//
//   - daily and weekly summaries are derived from complete snapshots; no
//     separate rollup table is needed
//   - buckets are grouped by `first_observed_at` in UTC and labelled "first
//     observed activity"
//   - cost means include only sessions with no `zero_cost_token_turns` and
//     report the excluded count
//   - token fields are summed, but the cache-write-inclusive total is
//     unavailable when any session has `cache_write_missing_turns > 0`
//   - the cached-input ratio is computed from summed cached and summed
//     uncached input, not as an average of per-session ratios
//   - smell and nudge counts are summed
//   - recurrence is recurrences divided by eligible closed nudges, and null
//     when the denominator is zero
//   - blame is averaged only across non-null shares
//   - trap signatures are grouped by distinct sessions and by findings
//     separately
//   - spend is grouped from the per-turn pair rows
//
// Everything here is pure: the application layer supplies the snapshots and
// their child rows.

import type { SpendPairRow, TrapSignatureRow } from "../entities/metrics.ts"
import type { MetricSnapshot } from "../entities/metrics.ts"

/** The granularity of a rollup. `session` is not a rollup: it is one point per session. */
export type RollupGranularity = "day" | "week"

/** The bucket a snapshot falls into, in UTC. */
export type RollupBucket = {
  /** The bucket's start, in milliseconds: midnight UTC of the day, or of the week. */
  start: number
  /** The bucket's end, exclusive: the next midnight UTC, or the next week. */
  end: number
  /** `YYYY-MM-DD` in UTC: the day, or the Monday the week starts on. */
  key: string
}

/** One day in UTC, as a `YYYY-MM-DD` key. */
const dayKeyUTC = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/**
 * The UTC day a timestamp falls into.
 *
 * The bucket is a calendar day in UTC, not in the viewer's timezone: two
 * readers of the same series must see the same buckets.
 */
export function dayBucket(ms: number): RollupBucket {
  const start = Date.UTC(
    new Date(ms).getUTCFullYear(),
    new Date(ms).getUTCMonth(),
    new Date(ms).getUTCDate(),
  )
  return { start, end: start + 86_400_000, key: dayKeyUTC(start) }
}

/**
 * The UTC week a timestamp falls into.
 *
 * The week starts on Monday, which is the ISO convention and the one
 * `toISOString()` already uses for the week's key.
 */
export function weekBucket(ms: number): RollupBucket {
  const day = dayBucket(ms)
  // getUTCDay() is 0 for Sunday; shift it so Monday is the first day.
  const weekday = (new Date(day.start).getUTCDay() + 6) % 7
  const start = day.start - weekday * 86_400_000
  return { start, end: start + 7 * 86_400_000, key: dayKeyUTC(start) }
}

/** The bucket a timestamp falls into, at the given granularity. */
export function bucketFor(ms: number, granularity: RollupGranularity): RollupBucket {
  return granularity === "day" ? dayBucket(ms) : weekBucket(ms)
}

/** The measures of one bucket: what the API returns as one point. */
export type RollupPoint = {
  /** The bucket's start, in milliseconds. */
  bucketStart: number
  /** The bucket's end, exclusive, in milliseconds. */
  bucketEnd: number
  /** `YYYY-MM-DD` in UTC. */
  bucketKey: string
  /** How many sessions the bucket holds. */
  sessionCount: number
  /** Sessions whose cost is unresolved, left out of the cost mean. */
  excludedCostSessions: number
  /** Sessions left out of the bucket because they are incomplete. */
  excludedIncompleteSessions: number
  /** Sessions in the bucket whose first turn predates their first observation. */
  startTimeAnomalySessions: number
  /** The mean total cost of the sessions whose cost is resolved. */
  meanTotalCost: number | null
  /** The mean of the cached-input ratio, computed from summed cached and uncached input. */
  cachedInputRatio: number | null
  /** The summed token fields. */
  tokens: {
    input: number
    cached: number
    cacheWrite: number
    output: number
    reasoning: number
    columnBackedTurnTokens: number | null
    /** Null when any session in the bucket has a missing cache-write value. */
    totalTurnTokens: number | null
    /** Sessions in the bucket whose cache-write value could not be read. */
    cacheWriteMissingTurns: number
    /** Sessions in the bucket with no turns at all: no token denominator. */
    sessionsWithoutTurns: number
  }
  /** The summed smell counts. */
  smells: {
    contextBombs: number
    thrashLoops: number
    cacheCliffs: number
  }
  /** The mean of the non-null blame shares; null when no session has one. */
  blame: {
    topOrigin: string | null
    topOriginShare: number | null
    /** The mean window size across the sessions that have a blame share. */
    windowSteps: number | null
    /** How many sessions carried a blame share at all. */
    sessions: number
  } | null
  /** The summed nudge counts, with the availability rule. */
  nudges: {
    /** Null when nudges were disabled, mixed or unknown across the bucket. */
    enabled: boolean | null
    /** Null when nudges were disabled in the bucket: disabled is not zero. */
    count: number | null
    /** Null when nudges were disabled in the bucket. */
    eligible: number | null
    /** Recurrences over eligible nudges; null when the denominator is zero. */
    sameTriggerRecurrences: number | null
  }
  /** The revert measures; `wastedCost` is null until a revert row exists. */
  reverts: {
    count: number
    wastedCost: number | null
  }
  /** The trap signatures of the bucket: findings and distinct sessions separately. */
  traps: {
    kind: string
    signature: string
    occurrences: number
    sessionCount: number
    /** The distinct sessions of the bucket that hit the signature. */
    sessionIDs: string[]
  }[]
  /** The spend of the bucket, grouped by the agent/provider/model pair. */
  spendByPair: {
    agent: string
    providerID: string
    modelID: string
    turnCost: number
    /** The pair's share of the bucket's turn cost; null on a zero denominator. */
    share: number | null
    /** The distinct sessions of the bucket that used the pair. */
    sessionIDs: string[]
  }[]
}

/** The rows one bucket is computed from: the snapshots and their children. */
export type RollupInputs = {
  granularity: RollupGranularity
  /** The complete snapshots of the scope, in any order. */
  snapshots: MetricSnapshot[]
  /** The trap-signature rows of the scope, keyed by session id. */
  trapsBySession: Map<string, TrapSignatureRow[]>
  /** The per-turn spend pairs of the scope, keyed by session id. */
  pairsBySession: Map<string, SpendPairRow[]>
}

/**
 * The buckets of a scope, one per day or week that holds a session.
 *
 * Only complete snapshots make a bucket: an incomplete session has no known
 * end, so its measures would change. The count of the sessions left out is
 * the bucket's own: an incomplete session is left out of the bucket its
 * first-observed time falls into, and it is counted there.
 */
export function rollupSeries(inputs: RollupInputs): RollupPoint[] {
  const complete = inputs.snapshots.filter((s) => s.isComplete)

  const buckets = new Map<string, RollupBucket>()
  const byBucket = new Map<string, MetricSnapshot[]>()
  for (const snapshot of complete) {
    const bucket = bucketFor(snapshot.firstObservedAt, inputs.granularity)
    buckets.set(bucket.key, bucket)
    const list = byBucket.get(bucket.key) ?? []
    list.push(snapshot)
    byBucket.set(bucket.key, list)
  }

  // The incomplete sessions, counted in the bucket they fall into. The count
  // is the bucket's own: a reader of one bucket wants to know how many
  // sessions of that bucket were left out, not how many the whole project
  // has.
  const incompleteByBucket = new Map<string, number>()
  for (const snapshot of inputs.snapshots) {
    if (snapshot.isComplete) continue
    const key = bucketFor(snapshot.firstObservedAt, inputs.granularity).key
    incompleteByBucket.set(key, (incompleteByBucket.get(key) ?? 0) + 1)
  }

  const keys = [...buckets.keys()].sort()
  return keys.map((key) => {
    const bucket = buckets.get(key)!
    const snapshots = byBucket.get(key) ?? []
    return rollupPoint(bucket, snapshots, inputs, incompleteByBucket.get(key) ?? 0)
  })
}

/** One bucket's measures. */
function rollupPoint(
  bucket: RollupBucket,
  snapshots: MetricSnapshot[],
  inputs: RollupInputs,
  excludedIncomplete: number,
): RollupPoint {
  // Cost: the mean over the sessions whose cost is resolved. A session with
  // an unresolved cost has no usable cost, so averaging its zero would
  // understate the bucket.
  const costEligible = snapshots.filter((s) => s.zeroCostTokenTurns === 0)
  const excludedCostSessions = snapshots.length - costEligible.length
  const meanTotalCost = costEligible.length
    ? costEligible.reduce((s, snap) => s + snap.turnCost + snap.compactionCost + snap.auxCost, 0) /
      costEligible.length
    : null

  // Tokens: summed. A session with no turns has no token denominator, so it
  // contributes no tokens and is counted separately.
  const withTurns = snapshots.filter((s) => s.turnCount > 0)
  const input = withTurns.reduce((s, snap) => s + snap.inputTokens, 0)
  const cached = withTurns.reduce((s, snap) => s + snap.cachedTokens, 0)
  const cacheWrite = withTurns.reduce((s, snap) => s + snap.cacheWriteTokens, 0)
  const output = withTurns.reduce((s, snap) => s + snap.outputTokens, 0)
  const reasoning = withTurns.reduce((s, snap) => s + snap.reasoningTokens, 0)
  const subtotal = input + cached + output + reasoning
  // A bucket with no turn-bearing session has no token denominator: the
  // measure is unavailable, not zero.
  const columnBackedTurnTokens = withTurns.length ? subtotal : null
  const cacheWriteMissingTurns = withTurns.reduce((s, snap) => s + snap.cacheWriteMissingTurns, 0)
  // The cache-write-inclusive total needs every turn of every session to have
  // a parseable value. One missing value makes the total unavailable, not
  // zero.
  const totalTurnTokens =
    withTurns.length === 0 || cacheWriteMissingTurns > 0 ? null : subtotal + cacheWrite

  // The cached-input ratio comes from the summed cached and uncached input,
  // never from an average of per-session ratios: the sessions have different
  // sizes, and averaging their ratios would weight a small session as much
  // as a large one.
  const denominator = input + cached
  const cachedInputRatio = denominator > 0 ? cached / denominator : null

  const smells = {
    contextBombs: snapshots.reduce((s, snap) => s + snap.contextBombCount, 0),
    thrashLoops: snapshots.reduce((s, snap) => s + snap.thrashLoopCount, 0),
    cacheCliffs: snapshots.reduce((s, snap) => s + snap.cacheCliffCount, 0),
  }

  // Blame: averaged only across the sessions that have a share. A session
  // with no eligible billed input has no share to average in.
  const blamed = snapshots.filter((s) => s.blameTopOriginShare !== undefined)
  const blame =
    blamed.length === 0
      ? null
      : {
          topOrigin: topOriginOf(blamed),
          topOriginShare:
            blamed.reduce((s, snap) => s + (snap.blameTopOriginShare ?? 0), 0) / blamed.length,
          windowSteps:
            blamed.reduce((s, snap) => s + snap.blameWindowSteps, 0) / blamed.length,
          sessions: blamed.length,
        }

  // Nudges: the counts are summed, but the availability rule is not: a
  // bucket in which nudges were disabled in one session and enabled in
  // another has no single setting, so its nudge count is unavailable. A
  // bucket whose setting is unknown is unavailable too: "disabled" and
  // "unknown" must not be confused with "zero nudges".
  const enabledValues = snapshots.map((s) => s.nudgesEnabled)
  const known = enabledValues.filter((v) => v !== undefined && v !== null)
  const enabled =
    known.length === 0 || known.length !== enabledValues.length
      ? null
      : known.every((v) => v === known[0])
        ? known[0]!
        : null
  // The count is available only when every session in the bucket agrees that
  // nudges were on.
  const nudgeAvailable = enabled === true
  const nudgeCount = snapshots.reduce((s, snap) => s + snap.nudgeCount, 0)
  const nudgeEligible = snapshots.reduce((s, snap) => s + snap.nudgeEligibleCount, 0)
  // The recurrence count is summed over the sessions that report one. A
  // session whose recurrence was never measured contributes nothing to the
  // numerator, and the denominator (the eligible nudges) says how many
  // nudges the recurrence rate covers.
  const recurrenceKnown = snapshots.filter((s) => s.nudgeRecurrenceCount !== null)
  const recurrenceTotal = recurrenceKnown.reduce(
    (s, snap) => s + (snap.nudgeRecurrenceCount ?? 0),
    0,
  )
  // The recurrence is the recurrences divided by the eligible closed nudges.
  // A zero denominator is null, not zero: there was nothing to recur after.
  const sameTriggerRecurrences =
    nudgeEligible > 0 && nudgeAvailable ? recurrenceTotal / nudgeEligible : null

  // Reverts: the count is summed. The wasted cost is null until a revert row
  // exists in scope: a zero would read as "nothing was ever wasted".
  const revertCount = snapshots.reduce((s, snap) => s + snap.revertCount, 0)
  const revertedCost = snapshots.reduce((s, snap) => s + snap.revertedCost, 0)

  // Traps: the findings are summed per signature and the distinct sessions
  // are counted separately.
  const traps = groupTraps(snapshots, inputs.trapsBySession)

  // Spend: grouped from the per-turn pair rows of the bucket's sessions.
  const spendByPair = groupSpend(snapshots, inputs.pairsBySession)

  return {
    bucketStart: bucket.start,
    bucketEnd: bucket.end,
    bucketKey: bucket.key,
    sessionCount: snapshots.length,
    excludedCostSessions,
    excludedIncompleteSessions: excludedIncomplete,
    startTimeAnomalySessions: snapshots.filter((s) => s.startTimeAnomaly).length,
    meanTotalCost,
    cachedInputRatio,
    tokens: {
      input,
      cached,
      cacheWrite,
      output,
      reasoning,
      columnBackedTurnTokens,
      totalTurnTokens,
      cacheWriteMissingTurns,
      sessionsWithoutTurns: snapshots.length - withTurns.length,
    },
    smells,
    blame,
    nudges: {
      enabled,
      count: nudgeAvailable ? nudgeCount : null,
      eligible: nudgeAvailable ? nudgeEligible : null,
      sameTriggerRecurrences,
    },
    reverts: {
      count: revertCount,
      wastedCost: revertCount > 0 ? revertedCost : null,
    },
    traps,
    spendByPair,
  }
}

/** The most common top origin of the blamed sessions. */
function topOriginOf(snapshots: MetricSnapshot[]): string | null {
  const counts = new Map<string, number>()
  for (const snapshot of snapshots) {
    const name = snapshot.blameTopOriginName
    if (!name) continue
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  let best: string | null = null
  let bestCount = 0
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name
      bestCount = count
    }
  }
  return best
}

/** The trap signatures of a bucket: findings and distinct sessions separately. */
function groupTraps(
  snapshots: MetricSnapshot[],
  trapsBySession: Map<string, TrapSignatureRow[]>,
): {
  kind: string
  signature: string
  occurrences: number
  sessionCount: number
  sessionIDs: string[]
}[] {
  const groups = new Map<string, { kind: string; signature: string; occurrences: number; sessions: Set<string> }>()
  for (const snapshot of snapshots) {
    for (const row of trapsBySession.get(snapshot.sessionID) ?? []) {
      const key = `${row.kind}|${row.signature}`
      const group = groups.get(key) ?? {
        kind: row.kind,
        signature: row.signature,
        occurrences: 0,
        sessions: new Set<string>(),
      }
      group.occurrences += row.occurrences
      group.sessions.add(snapshot.sessionID)
      groups.set(key, group)
    }
  }
  return [...groups.values()]
    .map((g) => ({
      kind: g.kind,
      signature: g.signature,
      occurrences: g.occurrences,
      sessionCount: g.sessions.size,
      sessionIDs: [...g.sessions],
    }))
    .sort((a, b) => b.occurrences - a.occurrences || b.sessionCount - a.sessionCount)
}

/** The spend of a bucket, grouped by the agent/provider/model pair. */
function groupSpend(
  snapshots: MetricSnapshot[],
  pairsBySession: Map<string, SpendPairRow[]>,
): {
  agent: string
  providerID: string
  modelID: string
  turnCost: number
  share: number | null
  sessionIDs: string[]
}[] {
  const groups = new Map<
    string,
    { agent: string; providerID: string; modelID: string; turnCost: number; sessions: Set<string> }
  >()
  for (const snapshot of snapshots) {
    for (const row of pairsBySession.get(snapshot.sessionID) ?? []) {
      const key = `${row.agent}|${row.providerID}|${row.modelID}`
      const group = groups.get(key) ?? {
        agent: row.agent,
        providerID: row.providerID,
        modelID: row.modelID,
        turnCost: 0,
        sessions: new Set<string>(),
      }
      group.turnCost += row.turnCost
      group.sessions.add(snapshot.sessionID)
      groups.set(key, group)
    }
  }
  const total = [...groups.values()].reduce((s, g) => s + g.turnCost, 0)
  return [...groups.values()]
    .map((g) => ({
      agent: g.agent,
      providerID: g.providerID,
      modelID: g.modelID,
      turnCost: g.turnCost,
      share: total > 0 ? g.turnCost / total : null,
      sessionIDs: [...g.sessions],
    }))
    .sort((a, b) => b.turnCost - a.turnCost)
}
