// Use cases for the metrics-over-time feature: refresh one session's
// snapshot, refresh every stored session, read the session series of a
// directory, and record a user-declared rule marker.
//
// The domain rules stay pure (`src/domain/rules/metrics.ts`); this layer only
// orchestrates the repository and turns stored rows into the API's view.

import type { TraceRepository } from "../ports/trace-repository.ts"
import type { MetricSnapshot, RuleMarker, SpendPairRow, TrapSignatureRow } from "../../domain/entities/metrics.ts"
import { METRIC_DEFINITION_VERSION } from "../../domain/entities/metrics.ts"
import { measureSession, spendByPair, tokenMeasures, trapSignatures } from "../../domain/rules/metrics.ts"
import { rollupSeries, type RollupPoint } from "../../domain/rules/rollup.ts"

/** How many sessions one backfill page holds. */
export const METRICS_BACKFILL_PAGE = 200

export type SnapshotMetrics = {
  totalCost: number
  zeroCostTokenTurns: number
  tokens: ReturnType<typeof tokenMeasures>
  cachedInputRatio: number | null
  smells: {
    contextBombs: number
    thrashLoops: number
    cacheCliffs: number
  }
  blame: {
    topOrigin?: string
    topOriginShare?: number
    windowSteps: number
  } | null
  nudges: {
    enabled: boolean | null
    count: number
    eligible: number
    sameTriggerRecurrences: number | null
  }
  reverts: {
    count: number
    wastedCost: number | null
  }
  traps: { kind: string; signature: string; occurrences: number; sessionCount: number }[]
  spendByPair: {
    agent: string
    providerID: string
    modelID: string
    turnCost: number
    share: number | null
  }[]
}

export type SessionPoint = {
  firstObservedAt: number
  sessionID: string
  firstTurnStartedAt: number | null
  lastActivityAt: number
  complete: boolean
  startTimeAnomaly: boolean
  turnCount: number
  computedAt: number
  metrics: SnapshotMetrics
}

export type MarkerView = {
  markerID: string
  ruleLabel: string
  markedAt: number
}

export type ComparisonMean = { value: number | null; sessions: number }

export type MetricsComparison = {
  markerID: string
  status: "descriptive_only"
  before: {
    sessions: number
    meanTotalCost: ComparisonMean
    meanContextBombs: ComparisonMean
    /** Sessions left out of the cost mean because their cost is unresolved. */
    excludedCostSessions: number
  }
  after: {
    sessions: number
    meanTotalCost: ComparisonMean
    meanContextBombs: ComparisonMean
    /** Sessions left out of the cost mean because their cost is unresolved. */
    excludedCostSessions: number
  }
  deltaAfterMinusBefore: {
    totalCost: number | null
    contextBombs: number | null
  }
  /** Sessions inside this marker's windows that crossed a marker boundary. */
  excludedMixedSessions: number
  /**
   * Sessions inside this marker's windows left out of the cohorts because
   * their first turn started before the session was first observed.
   */
  excludedStartTimeAnomalies: number
}

/** The granularity of a series: one point per session, per day, or per week. */
export type MetricsGranularity = "session" | "day" | "week"

export type MetricsSeries = {
  scope: { directory: string }
  granularity: MetricsGranularity
  historyStart: number | null
  through: number
  pointCount: number
  sessionCount: number
  excludedIncompleteSessions: number
  excludedStartTimeAnomalies: number
  /** One point per session. Empty when the granularity is `day` or `week`. */
  series: SessionPoint[]
  /**
   * One point per day or week bucket, in UTC.
   *
   * Empty when the granularity is `session`: the session points are the
   * series then.
   */
  buckets: RollupPoint[]
  markers: MarkerView[]
  comparison: MetricsComparison | null
}

export interface BuildMetrics {
  /** Refresh one session's snapshot from its stored rows. */
  refresh(sessionID: string): Promise<MetricSnapshot | undefined>
  /** Refresh every stored session, paged by keyset. */
  refreshAll(): Promise<number>
  /** The series of a directory, at the requested granularity. */
  execute(request: { directory: string; markerId?: string; granularity?: MetricsGranularity }): Promise<MetricsSeries>
}

export interface RecordRuleMarker {
  execute(request: { directory: string; ruleLabel: string }): Promise<RuleMarker>
}

/** The mean of a measure over a cohort, with the number of eligible sessions. */
function mean(values: number[]): ComparisonMean {
  if (!values.length) return { value: null, sessions: 0 }
  return { value: values.reduce((s, v) => s + v, 0) / values.length, sessions: values.length }
}

export class BuildMetricsUseCase implements BuildMetrics {
  private readonly repo: TraceRepository

  constructor(repo: TraceRepository) {
    this.repo = repo
  }

  /**
   * Recompute one session's snapshot from the stored rows and store it.
   *
   * The snapshot is a full-session aggregate, so a resumed session's numbers
   * grow: the same primary key is updated, never appended.
   */
  async refresh(sessionID: string): Promise<MetricSnapshot | undefined> {
    const session = await this.repo.getSession(sessionID)
    if (!session) return undefined
    const trace = await this.repo.getTrace(sessionID)
    if (!trace) return undefined

    const runs = await this.repo.listRuns(sessionID)
    const nudges = await this.repo.listNudges(sessionID)
    const measures = measureSession({
      sessionID,
      projectID: session.projectID,
      directory: session.directory,
      parentID: session.parentID,
      firstObservedAt: session.timeCreated,
      timeUpdated: session.timeUpdated,
      turns: trace.turns,
      toolCalls: trace.toolCalls,
      compactions: trace.compactions,
      auxCost: trace.auxUsage.reduce((s, a) => s + a.cost, 0),
      runs,
      nudges,
      reverts: trace.reverts,
      computedAt: Date.now(),
    })

    const snapshot: MetricSnapshot = {
      sessionID,
      projectID: session.projectID,
      directory: session.directory,
      parentID: session.parentID,
      firstObservedAt: session.timeCreated,
      firstTurnStartedAt: measures.firstTurnStartedAt,
      lastActivityAt: measures.lastActivityAt,
      computedAt: measures.computedAt ?? Date.now(),
      definitionVersion: METRIC_DEFINITION_VERSION,
      turnCount: measures.turnCount,
      startTimeAnomaly: measures.startTimeAnomaly,
      isComplete: measures.isComplete,
      nudgesEnabled: measures.nudgesEnabled,
      zeroCostTokenTurns: measures.zeroCostTokenTurns,
      cacheWriteTokens: measures.cacheWriteTokens,
      cacheWriteMissingTurns: measures.cacheWriteMissingTurns,
      turnCost: measures.turnCost,
      compactionCost: measures.compactionCost,
      auxCost: measures.auxCost,
      inputTokens: measures.inputTokens,
      cachedTokens: measures.cachedTokens,
      outputTokens: measures.outputTokens,
      reasoningTokens: measures.reasoningTokens,
      contextBombCount: measures.contextBombCount,
      thrashLoopCount: measures.thrashLoopCount,
      cacheCliffCount: measures.cacheCliffCount,
      blameTopOriginName: measures.blameTopOriginName,
      blameTopOriginSummary: measures.blameTopOriginSummary,
      blameTopOriginShare: measures.blameTopOriginShare,
      blameWindowSteps: measures.blameWindowSteps,
      nudgeCount: measures.nudgeCount,
      nudgeRecurrenceCount: measures.nudgeRecurrenceCount ?? null,
      nudgeEligibleCount: measures.nudgeEligibleCount,
      revertCount: measures.revertCount,
      revertedCost: measures.revertedCost,
    }

    const trapRows: TrapSignatureRow[] = trapSignatures(trace.turns, trace.toolCalls, measures.turnCost).map(
      (row) => ({ sessionID, kind: row.kind, signature: row.signature, occurrences: row.occurrences }),
    )
    const spendPairs: SpendPairRow[] = spendByPair(trace.turns).map((row) => ({
      sessionID,
      agent: row.agent,
      providerID: row.providerID,
      modelID: row.modelID,
      turnCost: row.turnCost,
      turnCount: row.turnCount,
    }))

    await this.repo.saveMetricSnapshot(snapshot, trapRows, spendPairs)
    return snapshot
  }

  /**
   * Refresh every stored session.
   *
   * Paged by keyset over (time_created, session_id): `listSessions()` stops
   * at 500 rows, so a backfill that used it would silently skip history.
   */
  async refreshAll(): Promise<number> {
    let cursor = { timeCreated: -1, sessionID: "" }
    let refreshed = 0
    for (;;) {
      const page = await this.repo.listSessionPage(cursor, METRICS_BACKFILL_PAGE)
      if (!page.length) break
      for (const session of page) {
        await this.refresh(session.sessionID)
        refreshed += 1
        cursor = { timeCreated: session.timeCreated, sessionID: session.sessionID }
      }
      if (page.length < METRICS_BACKFILL_PAGE) break
    }
    return refreshed
  }

  /**
   * The series of a directory, at the requested granularity.
   *
   * At `session` granularity the series holds one point per stored session,
   * complete or not: an incomplete session is excluded from the marker
   * cohorts but stays visible, so a reader can see that a session happened
   * without pretending it ended.
   *
   * At `day` or `week` granularity the series holds one point per UTC bucket
   * of the first-observed activity, derived from the complete snapshots.
   */
  async execute(request: {
    directory: string
    markerId?: string
    granularity?: MetricsGranularity
  }): Promise<MetricsSeries> {
    const granularity = request.granularity ?? "session"
    const snapshots = await this.repo.listMetricSnapshots(request.directory)
    const markers = await this.repo.listRuleMarkers(request.directory)

    const series: SessionPoint[] = []
    for (const snapshot of snapshots) {
      series.push(await this.point(snapshot))
    }
    const complete = series.filter((p) => p.complete)
    const excludedIncomplete = series.length - complete.length
    const excludedAnomalies = complete.filter((p) => p.startTimeAnomaly).length

    const comparison = request.markerId ? this.compare(request.markerId, markers, complete) : null

    // The daily and weekly buckets come from the stored snapshots, in UTC.
    // The child rows are read once for the whole scope: a bucket needs the
    // trap signatures and the per-turn pairs of the sessions it holds.
    let buckets: RollupPoint[] = []
    if (granularity !== "session") {
      const trapsBySession = new Map<string, TrapSignatureRow[]>()
      const pairsBySession = new Map<string, SpendPairRow[]>()
      for (const snapshot of snapshots) {
        trapsBySession.set(snapshot.sessionID, await this.repo.listTrapSignatures(snapshot.sessionID))
        pairsBySession.set(snapshot.sessionID, await this.repo.listSpendPairs(snapshot.sessionID))
      }
      buckets = rollupSeries({
        granularity,
        snapshots,
        trapsBySession,
        pairsBySession,
      })
    }

    return {
      scope: { directory: request.directory },
      granularity,
      historyStart: series.length ? Math.min(...series.map((p) => p.firstObservedAt)) : null,
      through: series.length ? Math.max(...series.map((p) => p.lastActivityAt)) : Date.now(),
      pointCount: granularity === "session" ? series.length : buckets.length,
      sessionCount: complete.length,
      excludedIncompleteSessions: excludedIncomplete,
      excludedStartTimeAnomalies: excludedAnomalies,
      series: granularity === "session" ? series : [],
      buckets,
      markers: markers.map((m) => ({ markerID: m.markerID, ruleLabel: m.ruleLabel, markedAt: m.markedAt })),
      comparison,
    }
  }

  private async point(snapshot: MetricSnapshot): Promise<SessionPoint> {
    const tokens = tokenMeasures(snapshot)
    const denominator = snapshot.inputTokens + snapshot.cachedTokens
    const traps = await this.repo.listTrapSignatures(snapshot.sessionID)
    const pairs = await this.repo.listSpendPairs(snapshot.sessionID)
    const totalTurnCost = pairs.reduce((s, p) => s + p.turnCost, 0)
    return {
      firstObservedAt: snapshot.firstObservedAt,
      sessionID: snapshot.sessionID,
      firstTurnStartedAt: snapshot.firstTurnStartedAt ?? null,
      lastActivityAt: snapshot.lastActivityAt,
      complete: snapshot.isComplete,
      startTimeAnomaly: snapshot.startTimeAnomaly,
      turnCount: snapshot.turnCount,
      computedAt: snapshot.computedAt,
      metrics: {
        totalCost: snapshot.turnCost + snapshot.compactionCost + snapshot.auxCost,
        zeroCostTokenTurns: snapshot.zeroCostTokenTurns,
        tokens,
        cachedInputRatio: denominator > 0 ? snapshot.cachedTokens / denominator : null,
        smells: {
          contextBombs: snapshot.contextBombCount,
          thrashLoops: snapshot.thrashLoopCount,
          cacheCliffs: snapshot.cacheCliffCount,
        },
        blame:
          snapshot.blameTopOriginShare === undefined
            ? null
            : {
                topOrigin: snapshot.blameTopOriginName,
                topOriginShare: snapshot.blameTopOriginShare,
                windowSteps: snapshot.blameWindowSteps,
              },
        nudges: {
          enabled: snapshot.nudgesEnabled,
          count: snapshot.nudgeCount,
          eligible: snapshot.nudgeEligibleCount,
          // null means "not measured": the recurrence replay arrives in
          // slice 4, and a zero here would read as "never repeated"
          sameTriggerRecurrences: snapshot.nudgeRecurrenceCount,
        },
        reverts: {
          count: snapshot.revertCount,
          wastedCost: snapshot.revertCount > 0 ? snapshot.revertedCost : null,
        },
        // A trap signature's session count is 1 inside one session's snapshot;
        // the distinct-session count belongs to the cross-session view. A
        // client that groups the whole series counts the sessions itself:
        // one point is one session.
        traps: traps.map((t) => ({
          kind: t.kind,
          signature: t.signature,
          occurrences: t.occurrences,
          sessionCount: 1,
        })),
        spendByPair: pairs.map((p) => ({
          agent: p.agent,
          providerID: p.providerID,
          modelID: p.modelID,
          turnCost: p.turnCost,
          share: totalTurnCost > 0 ? p.turnCost / totalTurnCost : null,
        })),
      },
    }
  }

  /**
   * The before/after cohorts of one marker.
   *
   * The comparison is descriptive, not causal: it reports each cohort's size
   * and each mean's eligible-session count, and never labels a difference an
   * improvement.
   */
  private compare(markerID: string, markers: RuleMarker[], complete: SessionPoint[]): MetricsComparison | null {
    const marker = markers.find((m) => m.markerID === markerID)
    if (!marker) return null
    const markedAt = marker.markedAt
    const ordered = [...markers].sort((a, b) => a.markedAt - b.markedAt)
    const next = ordered.find((m) => m.markedAt > markedAt)
    // The window before this marker starts at the previous marker: a session
    // that started before an earlier marker belongs to that marker's cohort,
    // not to this one's.
    const previous = ordered.filter((m) => m.markedAt < markedAt).sort((a, b) => b.markedAt - a.markedAt)[0]

    const before: SessionPoint[] = []
    const after: SessionPoint[] = []
    let excludedMixed = 0
    let excludedAnomalies = 0

    // The two time windows this marker owns: the one before it, starting at
    // the previous marker (or at the start of history for the first one), and
    // the one after it, ending at the next marker. A session whose activity
    // lies entirely outside both belongs to another marker's comparison, so
    // this one neither counts it in a cohort nor reports it as excluded.
    const inMarkerWindows = (point: SessionPoint): boolean => {
      const beforeStart = previous ? previous.markedAt : Number.NEGATIVE_INFINITY
      const afterEnd = next ? next.markedAt : Number.POSITIVE_INFINITY
      const overlapsBefore = point.firstObservedAt < markedAt && point.lastActivityAt >= beforeStart
      const overlapsAfter = point.lastActivityAt >= markedAt && point.firstObservedAt < afterEnd
      return overlapsBefore || overlapsAfter
    }

    for (const point of complete) {
      if (point.startTimeAnomaly) {
        // The anomaly count covers this marker's windows only, so it
        // describes the same sessions as the cohort it excludes them from.
        if (inMarkerWindows(point)) excludedAnomalies += 1
        continue
      }
      // A session that crosses a marker boundary belongs to neither side of
      // that marker.
      if (point.firstObservedAt < markedAt) {
        if (point.lastActivityAt >= markedAt) {
          excludedMixed += 1
          continue
        }
        // it also crosses the previous marker, so it is not this marker's
        // "before" cohort either
        if (previous && point.firstObservedAt < previous.markedAt) {
          excludedMixed += 1
          continue
        }
        before.push(point)
        continue
      }
      if (next && point.lastActivityAt >= next.markedAt) {
        excludedMixed += 1
        continue
      }
      after.push(point)
    }

    // A session with an unresolved cost has no usable cost mean: averaging
    // its zero would understate the cohort.
    const costEligible = (points: SessionPoint[]) => points.filter((p) => p.metrics.zeroCostTokenTurns === 0)
    const beforeCost = mean(costEligible(before).map((p) => p.metrics.totalCost))
    const afterCost = mean(costEligible(after).map((p) => p.metrics.totalCost))
    const beforeBombs = mean(before.map((p) => p.metrics.smells.contextBombs))
    const afterBombs = mean(after.map((p) => p.metrics.smells.contextBombs))

    return {
      markerID,
      status: "descriptive_only",
      before: {
        sessions: before.length,
        meanTotalCost: beforeCost,
        meanContextBombs: beforeBombs,
        // the sessions excluded from the cost mean, so a smaller mean count
        // than the cohort size is explained
        excludedCostSessions: before.length - costEligible(before).length,
      },
      after: {
        sessions: after.length,
        meanTotalCost: afterCost,
        meanContextBombs: afterBombs,
        excludedCostSessions: after.length - costEligible(after).length,
      },
      deltaAfterMinusBefore: {
        totalCost: beforeCost.value === null || afterCost.value === null ? null : afterCost.value - beforeCost.value,
        contextBombs:
          beforeBombs.value === null || afterBombs.value === null ? null : afterBombs.value - beforeBombs.value,
      },
      excludedMixedSessions: excludedMixed,
      excludedStartTimeAnomalies: excludedAnomalies,
    }
  }
}

export class RecordRuleMarkerUseCase implements RecordRuleMarker {
  private readonly repo: TraceRepository

  constructor(repo: TraceRepository) {
    this.repo = repo
  }

  /**
   * Store a rule marker: the user's declared effective time of a project
   * instruction. The server stamps `markedAt`; the caller supplies only the
   * raw directory and the label.
   */
  async execute(request: { directory: string; ruleLabel: string }): Promise<RuleMarker> {
    const marker: RuleMarker = {
      markerID: crypto.randomUUID(),
      directory: request.directory,
      ruleLabel: request.ruleLabel,
      markedAt: Date.now(),
    }
    await this.repo.saveRuleMarker(marker)
    return marker
  }
}
