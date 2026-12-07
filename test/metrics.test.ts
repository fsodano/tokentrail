// The metrics-over-time rules: session snapshots, completeness, the
// start-time anomaly, cache-write coverage, nudge settings, and the marker
// cohorts.

import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"
import { BuildMetricsUseCase, RecordRuleMarkerUseCase } from "../src/application/use-cases/metrics.ts"
import { emptyTokens, type Run } from "../src/domain/entities/trace.ts"
import {
  cachedInputRatio,
  effectiveNudgesEnabled,
  isSessionComplete,
  latestRun,
  readCacheWrite,
  spendByPair,
  tokenMeasures,
} from "../src/domain/rules/metrics.ts"

const dir = mkdtempSync(join(tmpdir(), "tokentrail-metrics-"))

const turn = (
  sessionID: string,
  messageID: string,
  over: Partial<Parameters<SqliteTraceRepository["upsertTurn"]>[0]> = {},
) => ({
  sessionID,
  messageID,
  cost: 0.01,
  tokens: { ...emptyTokens(), input: 100, output: 20 },
  seq: 0,
  ...over,
})

describe("the metric rules", () => {
  test("a session whose only end signal is idle is complete", () => {
    expect(isSessionComplete([{ sessionID: "s", status: "idle", time: 100 }])).toBe(true)
  })

  test("a session with no run rows is incomplete", () => {
    expect(isSessionComplete([])).toBe(false)
  })

  test("a latest started run means the session is incomplete", () => {
    expect(
      isSessionComplete([
        { sessionID: "s", status: "succeeded", time: 100, runOrder: 1 },
        { sessionID: "s", status: "started", time: 200, runOrder: 2 },
      ]),
    ).toBe(false)
  })

  test("the latest run decides, not the newest timestamp alone", () => {
    expect(
      isSessionComplete([
        { sessionID: "s", status: "started", time: 500, runOrder: 2 },
        { sessionID: "s", status: "succeeded", time: 100, runOrder: 1 },
      ]),
    ).toBe(false)
  })

  test("legacy rows with the same millisecond cannot be ordered, so the session stays incomplete", () => {
    const runs = [
      { sessionID: "s", status: "started", time: 7000 },
      { sessionID: "s", status: "succeeded", time: 7000 },
    ]
    expect(latestRun(runs)?.orderKnown).toBe(false)
    expect(isSessionComplete(runs)).toBe(false)
  })

  test("legacy rows with distinct times are ordered by time", () => {
    const runs = [
      { sessionID: "s", status: "started", time: 1000 },
      { sessionID: "s", status: "succeeded", time: 2000 },
    ]
    expect(latestRun(runs)?.orderKnown).toBe(true)
    expect(isSessionComplete(runs)).toBe(true)
  })

  test("disabled nudges are not zero nudges: the setting is stored per run", () => {
    expect(effectiveNudgesEnabled([{ sessionID: "s", status: "started", time: 1, nudgesEnabled: false }])).toBe(false)
    expect(effectiveNudgesEnabled([{ sessionID: "s", status: "started", time: 1, nudgesEnabled: true }])).toBe(true)
  })

  test("a mixed run history has no known nudge setting", () => {
    expect(
      effectiveNudgesEnabled([
        { sessionID: "s", status: "started", time: 1, runOrder: 1, nudgesEnabled: true },
        { sessionID: "s", status: "started", time: 2, runOrder: 2, nudgesEnabled: false },
      ]),
    ).toBeNull()
  })

  test("an unknown run history has no known nudge setting", () => {
    expect(effectiveNudgesEnabled([{ sessionID: "s", status: "started", time: 1 }])).toBeNull()
    expect(effectiveNudgesEnabled([])).toBeNull()
  })

  test("the cached-input ratio is cached over input plus cached", () => {
    expect(cachedInputRatio(1000, 300)).toBeCloseTo(300 / 1300, 10)
  })

  test("the cached-input ratio is null without a denominator", () => {
    expect(cachedInputRatio(0, 0)).toBeNull()
  })

  test("a cache-write value is read from the stored JSON", () => {
    expect(readCacheWrite(JSON.stringify({ cacheWrite: 50 }))).toEqual({ tokens: 50, missing: false })
    expect(readCacheWrite(JSON.stringify({ cacheWrite: 0 }))).toEqual({ tokens: 0, missing: false })
  })

  test("a missing or malformed cache-write value is reported, never read as zero", () => {
    expect(readCacheWrite(JSON.stringify({ input: 10 })).missing).toBe(true)
    expect(readCacheWrite("not json").missing).toBe(true)
    expect(readCacheWrite(undefined).missing).toBe(true)
    expect(readCacheWrite(JSON.stringify({ input: 10 })).tokens).toBe(0)
  })

  test("the complete turn-token total is null when a cache-write value is missing", () => {
    const measures = tokenMeasures({
      turnCount: 2,
      inputTokens: 1000,
      cachedTokens: 300,
      outputTokens: 200,
      reasoningTokens: 50,
      cacheWriteTokens: 50,
      cacheWriteMissingTurns: 0,
    })
    expect(measures.columnBackedTurnTokens).toBe(1550)
    expect(measures.totalTurnTokens).toBe(1600)

    const partial = tokenMeasures({
      turnCount: 2,
      inputTokens: 1000,
      cachedTokens: 300,
      outputTokens: 200,
      reasoningTokens: 50,
      cacheWriteTokens: 50,
      cacheWriteMissingTurns: 2,
    })
    expect(partial.totalTurnTokens).toBeNull()
    expect(partial.columnBackedTurnTokens).toBe(1550)
    expect(partial.cacheWriteMissingTurns).toBe(2)
  })

  test("a session with no turns has no token measure, not a zero one", () => {
    const measures = tokenMeasures({
      turnCount: 0,
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cacheWriteTokens: 0,
      cacheWriteMissingTurns: 0,
    })
    // a zero would read as "the session used no tokens", which is a claim
    // about efficiency rather than about missing data
    expect(measures.columnBackedTurnTokens).toBeNull()
    expect(measures.totalTurnTokens).toBeNull()
  })

  test("spend is attributed per turn, with build and unknown for the missing parts", () => {
    const pairs = spendByPair([
      { ...turn("s", "m1"), agent: "plan", providerID: "anthropic", modelID: "claude", cost: 0.5 },
      { ...turn("s", "m2"), agent: "plan", providerID: "anthropic", modelID: "claude", cost: 0.25 },
      { ...turn("s", "m3"), cost: 0.25 },
    ])
    expect(pairs).toHaveLength(2)
    const plan = pairs.find((p) => p.agent === "plan")
    expect(plan?.turnCost).toBeCloseTo(0.75, 10)
    expect(plan?.turnCount).toBe(2)
    const build = pairs.find((p) => p.agent === "build")
    expect(build?.providerID).toBe("unknown")
    expect(build?.modelID).toBe("unknown")
  })
})

describe("the session snapshot", () => {
  test("a zero-turn session has no turn data, not a zero cost", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "zero-turn.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 1500 })

    const metrics = new BuildMetricsUseCase(repo)
    const snapshot = await metrics.refresh("s1")

    expect(snapshot?.turnCount).toBe(0)
    expect(snapshot?.firstTurnStartedAt).toBeUndefined()
    expect(snapshot?.isComplete).toBe(true)
    expect(snapshot?.turnCost).toBe(0)
    // no turn means no token denominator
    expect(snapshot?.inputTokens).toBe(0)
    expect(snapshot?.cachedTokens).toBe(0)

    const series = await metrics.execute({ directory: "/work/demo" })
    expect(series.series[0]?.metrics.cachedInputRatio).toBeNull()
    // a session with no turns has no token measure: unavailable, not zero
    expect(series.series[0]?.metrics.tokens.totalTurnTokens).toBeNull()
    expect(series.series[0]?.metrics.tokens.columnBackedTurnTokens).toBeNull()
    await repo.close()
  })

  test("a session whose time_created is later than its first turn is flagged as an anomaly", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "anomaly.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      // the session row was created long after its first turn started
      timeCreated: 1_000_000,
      timeUpdated: 1_000_000,
    })
    await repo.upsertTurn(turn("s1", "m1", { timeStarted: 500, timeEnded: 900 }))
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 1_000_000 })

    const metrics = new BuildMetricsUseCase(repo)
    const snapshot = await metrics.refresh("s1")
    expect(snapshot?.startTimeAnomaly).toBe(true)
    expect(snapshot?.firstTurnStartedAt).toBe(500)
    expect(snapshot?.firstObservedAt).toBe(1_000_000)

    // an anomalous session is counted as excluded from the marker cohorts
    const series = await metrics.execute({ directory: "/work/demo" })
    expect(series.excludedStartTimeAnomalies).toBe(1)
    await repo.close()
  })

  test("a session with no run rows is incomplete and excluded from the cohorts", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "no-runs.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await repo.upsertTurn(turn("s1", "m1", { timeStarted: 1000, timeEnded: 1500 }))

    const metrics = new BuildMetricsUseCase(repo)
    const snapshot = await metrics.refresh("s1")
    expect(snapshot?.isComplete).toBe(false)

    const series = await metrics.execute({ directory: "/work/demo" })
    expect(series.pointCount).toBe(1)
    expect(series.sessionCount).toBe(0)
    expect(series.excludedIncompleteSessions).toBe(1)
    await repo.close()
  })

  test("an idle-only session is complete", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "idle-snapshot.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await repo.recordRun({ sessionID: "s1", status: "idle", time: 2000 })

    const metrics = new BuildMetricsUseCase(repo)
    const snapshot = await metrics.refresh("s1")
    expect(snapshot?.isComplete).toBe(true)
    await repo.close()
  })

  test("cache-write tokens are parsed from the stored JSON and missing values are counted", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "cache-write.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await repo.upsertTurn(
      turn("s1", "m1", {
        tokens: { ...emptyTokens(), input: 100, output: 20, cacheWrite: 40 },
      }),
    )
    // a legacy turn whose stored JSON has no cache-write field at all
    await repo.upsertTurn(
      turn("s1", "m2", {
        tokens: { ...emptyTokens(), input: 100, output: 20 },
        tokensJSON: JSON.stringify({ input: 100, output: 20, reasoning: 0, cacheRead: 0 }),
      }),
    )
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 2000 })

    const metrics = new BuildMetricsUseCase(repo)
    const snapshot = await metrics.refresh("s1")

    expect(snapshot?.cacheWriteTokens).toBe(40)
    expect(snapshot?.cacheWriteMissingTurns).toBe(1)

    const series = await metrics.execute({ directory: "/work/demo" })
    expect(series.series[0]?.metrics.tokens.cacheWriteMissingTurns).toBe(1)
    // the complete total is unavailable, the column-backed subtotal is not
    expect(series.series[0]?.metrics.tokens.totalTurnTokens).toBeNull()
    // input 100 + output 20 per turn, two turns
    expect(series.series[0]?.metrics.tokens.columnBackedTurnTokens).toBe(240)
    await repo.close()
  })

  test("disabled nudges, zero nudges and a mixed setting stay apart", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "nudge-settings.db"))
    const metrics = new BuildMetricsUseCase(repo)

    const seed = async (
      sessionID: string,
      runs: { status: Run["status"]; nudgesEnabled?: boolean }[],
    ) => {
      await repo.upsertSession({
        sessionID,
        directory: "/work/demo",
        source: "opencode",
        timeCreated: 1000,
        timeUpdated: 2000,
      })
      for (const [i, run] of runs.entries()) {
        await repo.recordRun({
          sessionID,
          status: run.status,
          time: 1000 + i,
          ...(run.nudgesEnabled === undefined ? {} : { nudgesEnabled: run.nudgesEnabled }),
        })
      }
    }

    // nudges off for the whole session
    await seed("disabled", [{ status: "started", nudgesEnabled: false }])
    // nudges on, but none fired
    await seed("zero", [{ status: "started", nudgesEnabled: true }])
    // one run on, one off
    await seed("mixed", [
      { status: "started", nudgesEnabled: true },
      { status: "started", nudgesEnabled: false },
    ])

    expect((await metrics.refresh("disabled"))?.nudgesEnabled).toBe(false)
    expect((await metrics.refresh("zero"))?.nudgesEnabled).toBe(true)
    expect((await metrics.refresh("mixed"))?.nudgesEnabled).toBeNull()

    const series = await metrics.execute({ directory: "/work/demo" })
    const byID = new Map(series.series.map((p) => [p.sessionID, p]))
    expect(byID.get("disabled")?.metrics.nudges.enabled).toBe(false)
    expect(byID.get("zero")?.metrics.nudges.enabled).toBe(true)
    expect(byID.get("zero")?.metrics.nudges.count).toBe(0)
    expect(byID.get("mixed")?.metrics.nudges.enabled).toBeNull()
    await repo.close()
  })

  test("a duplicate terminal event recomputes the same snapshot instead of adding one", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "dup-terminal.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await repo.upsertTurn(turn("s1", "m1", { timeStarted: 1000, timeEnded: 1500 }))
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 2000 })

    const metrics = new BuildMetricsUseCase(repo)
    await metrics.refresh("s1")
    await metrics.refresh("s1")

    const series = await metrics.execute({ directory: "/work/demo" })
    expect(series.pointCount).toBe(1)
    expect(series.series[0]?.metrics.totalCost).toBeCloseTo(0.01, 10)
    await repo.close()
  })

  test("the total cost sums turn, compaction and auxiliary spend", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "cost.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await repo.upsertTurn(turn("s1", "m1", { cost: 0.5, timeStarted: 1000, timeEnded: 1500 }))
    await repo.upsertCompaction({ sessionID: "s1", eventID: "c1", cost: 0.2, seq: 1 })
    await repo.upsertAuxUsage({ sessionID: "s1", eventID: "a1", cost: 0.1, tokens: emptyTokens() })
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 2000 })

    const metrics = new BuildMetricsUseCase(repo)
    await metrics.refresh("s1")
    const series = await metrics.execute({ directory: "/work/demo" })
    expect(series.series[0]?.metrics.totalCost).toBeCloseTo(0.8, 10)
    await repo.close()
  })

  test("the snapshot's last activity uses the listSessions definition", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "activity.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 5000,
    })
    await repo.upsertTurn(turn("s1", "m1", { timeStarted: 1000, timeEnded: 3000 }))
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 5000 })

    const metrics = new BuildMetricsUseCase(repo)
    const snapshot = await metrics.refresh("s1")
    // MAX(turns.time_ended) wins over sessions.time_updated
    expect(snapshot?.lastActivityAt).toBe(3000)
    await repo.close()
  })

  test("a session with no ended turn falls back to the session row's time_updated", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "activity-fallback.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 5000,
    })
    await repo.upsertTurn(turn("s1", "m1", { timeStarted: 1000 }))
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 5000 })

    const metrics = new BuildMetricsUseCase(repo)
    const snapshot = await metrics.refresh("s1")
    expect(snapshot?.lastActivityAt).toBe(5000)
    await repo.close()
  })

  test("the smell counts come from the existing deterministic rules", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "smells.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 5000,
    })
    await repo.upsertTurn(turn("s1", "m1", { timeStarted: 1000, timeEnded: 1500 }))
    await repo.upsertToolCall({
      sessionID: "s1",
      messageID: "m1",
      toolID: "t1",
      name: "bash",
      status: "success",
      outputText: "x".repeat(40_000),
    })
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 5000 })

    const metrics = new BuildMetricsUseCase(repo)
    const snapshot = await metrics.refresh("s1")
    expect(snapshot?.contextBombCount).toBe(1)
    expect(snapshot?.thrashLoopCount).toBe(0)
    expect(snapshot?.cacheCliffCount).toBe(0)

    // the trap signature of the finding is stored with the snapshot
    const series = await metrics.execute({ directory: "/work/demo" })
    const traps = series.series[0]?.metrics.traps ?? []
    expect(traps).toHaveLength(1)
    expect(traps[0]?.kind).toBe("context_bomb")
    expect(traps[0]?.occurrences).toBe(1)
    // one session's own snapshot: the distinct-session count is one
    expect(traps[0]?.sessionCount).toBe(1)
    await repo.close()
  })

  test("a zero-cost turn with tokens is counted as an unresolved cost", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "zero-cost.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await repo.upsertTurn(turn("s1", "m1", { cost: 0, timeStarted: 1000, timeEnded: 1500 }))
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 2000 })

    const metrics = new BuildMetricsUseCase(repo)
    const snapshot = await metrics.refresh("s1")
    expect(snapshot?.zeroCostTokenTurns).toBe(1)
    await repo.close()
  })

  test("there is no revert history until a revert row exists", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "reverts.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 5000,
    })
    await repo.upsertTurn(turn("s1", "m1", { cost: 0.5, timeStarted: 1000, timeEnded: 1500 }))
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 5000 })

    const metrics = new BuildMetricsUseCase(repo)
    await metrics.refresh("s1")
    let series = await metrics.execute({ directory: "/work/demo" })
    expect(series.series[0]?.metrics.reverts.count).toBe(0)
    // no revert row means no history: not a zero-cost trend
    expect(series.series[0]?.metrics.reverts.wastedCost).toBeNull()

    // a committed revert that points at a known turn
    await repo.recordRevert({ sessionID: "s1", kind: "committed", time: 4000, toMessageID: "m1" })
    await repo.upsertTurn(turn("s1", "m2", { cost: 0.25, timeStarted: 2000, timeEnded: 2500 }))
    await metrics.refresh("s1")
    series = await metrics.execute({ directory: "/work/demo" })
    expect(series.series[0]?.metrics.reverts.count).toBe(1)
    // m2 came after the revert target, so its cost was rolled back
    expect(series.series[0]?.metrics.reverts.wastedCost).toBeCloseTo(0.25, 10)
    await repo.close()
  })

  test("the spend pairs carry their share of the session's turn cost", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "spend-pairs.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 5000,
    })
    await repo.upsertTurn(
      turn("s1", "m1", { cost: 0.75, agent: "plan", providerID: "anthropic", modelID: "claude" }),
    )
    await repo.upsertTurn(
      turn("s1", "m2", { cost: 0.25, agent: "plan", providerID: "anthropic", modelID: "claude" }),
    )
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 5000 })

    const metrics = new BuildMetricsUseCase(repo)
    await metrics.refresh("s1")
    const series = await metrics.execute({ directory: "/work/demo" })
    const pairs = series.series[0]?.metrics.spendByPair ?? []
    expect(pairs).toHaveLength(1)
    expect(pairs[0]?.agent).toBe("plan")
    expect(pairs[0]?.providerID).toBe("anthropic")
    expect(pairs[0]?.modelID).toBe("claude")
    expect(pairs[0]?.turnCost).toBeCloseTo(1, 10)
    expect(pairs[0]?.share).toBeCloseTo(1, 10)
    await repo.close()
  })
})

describe("the marker cohorts", () => {
  // A marker is stamped by the server, so the sessions around it are placed
  // relative to the marker time itself: the marker is created first, and the
  // sessions are then written around its timestamp. That keeps the test
  // independent of how long the suite takes to run.
  const seedSession = async (
    repo: SqliteTraceRepository,
    sessionID: string,
    created: number,
    ended: number,
  ) => {
    await repo.upsertSession({
      sessionID,
      directory: "/work/demo",
      source: "opencode",
      timeCreated: created,
      timeUpdated: ended,
    })
    await repo.upsertTurn(turn(sessionID, "m1", { cost: 0.1, timeStarted: created, timeEnded: ended }))
    await repo.recordRun({ sessionID, status: "succeeded", time: ended })
  }

  /**
   * A session whose first turn started before its own row was created:
   * the start-time anomaly the comparison leaves out.
   */
  const seedAnomalousSession = async (
    repo: SqliteTraceRepository,
    sessionID: string,
    created: number,
    ended: number,
  ) => {
    await repo.upsertSession({
      sessionID,
      directory: "/work/demo",
      source: "opencode",
      timeCreated: created,
      timeUpdated: ended,
    })
    // the turn started before the session row was created
    await repo.upsertTurn(turn(sessionID, "m1", { cost: 0.1, timeStarted: created - 5000, timeEnded: ended }))
    await repo.recordRun({ sessionID, status: "succeeded", time: ended })
  }

  test("a marker splits the sessions into a before and an after cohort", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "cohort.db"))
    const metrics = new BuildMetricsUseCase(repo)
    const markers = new RecordRuleMarkerUseCase(repo)

    // the marker first, so its timestamp is known exactly
    const marker = await markers.execute({ directory: "/work/demo", ruleLabel: "smaller excerpts" })
    const markedAt = marker?.markedAt ?? 0
    expect(marker).toBeDefined()

    // one session that ended before the marker, one that started after it
    await seedSession(repo, "before", markedAt - 20_000, markedAt - 15_000)
    await seedSession(repo, "after", markedAt + 1_000, markedAt + 2_000)
    await metrics.refreshAll()

    const series = await metrics.execute({ directory: "/work/demo", markerId: marker?.markerID })
    expect(series.comparison?.status).toBe("descriptive_only")
    expect(series.comparison?.before.sessions).toBe(1)
    expect(series.comparison?.after.sessions).toBe(1)
    expect(series.comparison?.before.meanTotalCost.sessions).toBe(1)
    expect(series.comparison?.deltaAfterMinusBefore.totalCost).toBeCloseTo(0, 10)
    await repo.close()
  })

  test("a session that crosses the marker belongs to neither cohort", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "crossing.db"))
    const metrics = new BuildMetricsUseCase(repo)
    const markers = new RecordRuleMarkerUseCase(repo)

    const marker = await markers.execute({ directory: "/work/demo", ruleLabel: "rule" })
    const markedAt = marker?.markedAt ?? 0

    // first observed before the marker, still active after it
    await seedSession(repo, "crossing", markedAt - 20_000, markedAt + 5_000)
    await seedSession(repo, "after", markedAt + 6_000, markedAt + 7_000)
    await metrics.refreshAll()

    const series = await metrics.execute({ directory: "/work/demo", markerId: marker?.markerID })
    expect(series.comparison?.excludedMixedSessions).toBe(1)
    expect(series.comparison?.before.sessions).toBe(0)
    expect(series.comparison?.after.sessions).toBe(1)
    await repo.close()
  })

  test("a session that started before an earlier marker is not in the later marker's before cohort", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "two-markers.db"))
    const metrics = new BuildMetricsUseCase(repo)
    const markers = new RecordRuleMarkerUseCase(repo)

    const first = await markers.execute({ directory: "/work/demo", ruleLabel: "first rule" })
    const firstAt = first?.markedAt ?? 0

    // a session that is older than the first marker
    await seedSession(repo, "ancient", firstAt - 20_000, firstAt - 15_000)

    // the second marker is later, with a window of its own before it
    await Bun.sleep(1100)
    const second = await markers.execute({ directory: "/work/demo", ruleLabel: "second rule" })
    const secondAt = second?.markedAt ?? 0
    // inside the second marker's window: after the first marker, before the
    // second one
    await seedSession(repo, "recent", firstAt + 100, secondAt - 100)
    await metrics.refreshAll()

    const series = await metrics.execute({ directory: "/work/demo", markerId: second?.markerID })
    // the recent session is in the second marker's window
    expect(series.comparison?.before.sessions).toBe(1)
    // the ancient one is outside it, and belongs to neither cohort
    expect(series.comparison?.excludedMixedSessions).toBe(1)
    await repo.close()
  })

  test("the excluded anomaly count covers only the marker's own windows", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "anomaly-scope.db"))
    const metrics = new BuildMetricsUseCase(repo)
    const markers = new RecordRuleMarkerUseCase(repo)

    const first = await markers.execute({ directory: "/work/demo", ruleLabel: "first rule" })
    const firstAt = first?.markedAt ?? 0

    // an anomalous session that is older than the first marker: it belongs
    // to the first marker's window, not to the second marker's
    await seedAnomalousSession(repo, "ancient-anomaly", firstAt - 20_000, firstAt - 15_000)
    // and a normal one from the same era: it is still reported as mixed
    await seedSession(repo, "ancient-normal", firstAt - 30_000, firstAt - 25_000)

    // the second marker is later, with a window of its own before it
    await Bun.sleep(1100)
    const second = await markers.execute({ directory: "/work/demo", ruleLabel: "second rule" })
    const secondAt = second?.markedAt ?? 0

    // an anomalous session inside the second marker's before window
    await seedAnomalousSession(repo, "recent-anomaly", firstAt + 100, secondAt - 100)
    // and a normal one, to show the cohort itself is not affected
    await seedSession(repo, "recent", firstAt + 200, secondAt - 200)
    await metrics.refreshAll()

    const series = await metrics.execute({ directory: "/work/demo", markerId: second?.markerID })
    // only the anomalous session inside this marker's window is excluded:
    // the ancient one is outside it, so this comparison does not report it
    expect(series.comparison?.excludedStartTimeAnomalies).toBe(1)
    // the ancient anomaly is not reported as mixed either: it is not a
    // session this comparison looked at, but the normal ancient one still
    // is
    expect(series.comparison?.excludedMixedSessions).toBe(1)
    // the normal session is still in the before cohort
    expect(series.comparison?.before.sessions).toBe(1)
    // the series-level count still covers every anomaly in the directory
    expect(series.excludedStartTimeAnomalies).toBe(2)
    await repo.close()
  })

  test("a session with an unresolved cost stays out of the cost mean", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "unresolved-cost.db"))
    const metrics = new BuildMetricsUseCase(repo)
    const markers = new RecordRuleMarkerUseCase(repo)

    const marker = await markers.execute({ directory: "/work/demo", ruleLabel: "rule" })
    const markedAt = marker?.markedAt ?? 0

    // one priced session and one whose cost was never resolved
    await seedSession(repo, "priced", markedAt - 20_000, markedAt - 15_000)
    await repo.upsertSession({
      sessionID: "unpriced",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: markedAt - 20_000,
      timeUpdated: markedAt - 15_000,
    })
    await repo.upsertTurn(
      turn("unpriced", "m1", { cost: 0, timeStarted: markedAt - 20_000, timeEnded: markedAt - 15_000 }),
    )
    await repo.recordRun({ sessionID: "unpriced", status: "succeeded", time: markedAt - 15_000 })
    await metrics.refreshAll()

    const series = await metrics.execute({ directory: "/work/demo", markerId: marker?.markerID })
    // both sessions are in the cohort
    expect(series.comparison?.before.sessions).toBe(2)
    // but only the priced one counts toward the cost mean
    expect(series.comparison?.before.meanTotalCost.sessions).toBe(1)
    expect(series.comparison?.before.excludedCostSessions).toBe(1)
    await repo.close()
  })

  test("without a marker there is no comparison", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "no-marker.db"))
    await seedSession(repo, "s1", 1000, 2000)
    const metrics = new BuildMetricsUseCase(repo)
    await metrics.refreshAll()

    const series = await metrics.execute({ directory: "/work/demo" })
    expect(series.comparison).toBeNull()
    expect(series.markers).toEqual([])
    await repo.close()
  })
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
