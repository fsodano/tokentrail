// The daily and weekly rollups.
//
// The rules come from docs/proposal-metrics-over-time.md section 4 ("Write
// and backfill behavior"):
//
//   - the buckets are the complete snapshots, grouped by `first_observed_at`
//     in UTC
//   - cost means include only the sessions whose cost is resolved, and the
//     excluded count is reported
//   - token fields are summed, and the cache-write-inclusive total is
//     unavailable when a turn's cache-write value is missing
//   - the cached-input ratio comes from the summed cached and uncached input,
//     not from an average of per-session ratios
//   - the recurrence is recurrences over eligible closed nudges, and null
//     when the denominator is zero
//   - blame is averaged only across the non-null shares
//   - the trap signatures are grouped by distinct sessions and by findings
//     separately
//   - the spend is grouped from the per-turn pair rows

import { describe, expect, test } from "bun:test"
import { bucketFor, dayBucket, rollupSeries, weekBucket } from "../src/domain/rules/rollup.ts"
import type { MetricSnapshot } from "../src/domain/entities/metrics.ts"

/** A snapshot with the given overrides; the defaults are a complete session. */
function snapshot(overrides: Partial<MetricSnapshot> = {}): MetricSnapshot {
  return {
    sessionID: "s1",
    directory: "/work/demo",
    firstObservedAt: Date.UTC(2026, 0, 5, 10, 0, 0),
    lastActivityAt: Date.UTC(2026, 0, 5, 11, 0, 0),
    computedAt: Date.UTC(2026, 0, 5, 11, 0, 0),
    definitionVersion: "v1",
    turnCount: 1,
    startTimeAnomaly: false,
    isComplete: true,
    nudgesEnabled: true,
    zeroCostTokenTurns: 0,
    cacheWriteTokens: 0,
    cacheWriteMissingTurns: 0,
    turnCost: 1,
    compactionCost: 0,
    auxCost: 0,
    inputTokens: 100,
    cachedTokens: 100,
    outputTokens: 100,
    reasoningTokens: 100,
    contextBombCount: 0,
    thrashLoopCount: 0,
    cacheCliffCount: 0,
    blameWindowSteps: 9,
    nudgeCount: 0,
    nudgeRecurrenceCount: 0,
    nudgeEligibleCount: 0,
    revertCount: 0,
    revertedCost: 0,
    ...overrides,
  }
}

describe("the UTC buckets", () => {
  test("a day bucket is the UTC calendar day", () => {
    const bucket = dayBucket(Date.UTC(2026, 0, 5, 23, 59, 59))
    expect(bucket.key).toBe("2026-01-05")
    expect(bucket.start).toBe(Date.UTC(2026, 0, 5))
    expect(bucket.end).toBe(Date.UTC(2026, 0, 6))
  })

  test("a week bucket starts on Monday", () => {
    // 2026-01-07 is a Wednesday: its week starts on Monday the 5th.
    const bucket = weekBucket(Date.UTC(2026, 0, 7, 12, 0, 0))
    expect(bucket.key).toBe("2026-01-05")
    expect(bucket.start).toBe(Date.UTC(2026, 0, 5))
    expect(bucket.end).toBe(Date.UTC(2026, 0, 12))
  })

  test("a Sunday falls in the week that started the previous Monday", () => {
    // 2026-01-11 is a Sunday; the week starts on the 5th.
    expect(weekBucket(Date.UTC(2026, 0, 11, 23, 0, 0)).key).toBe("2026-01-05")
    // 2026-01-12 is a Monday: a new week starts.
    expect(weekBucket(Date.UTC(2026, 0, 12)).key).toBe("2026-01-12")
  })

  test("the bucket is chosen by the granularity", () => {
    const at = Date.UTC(2026, 0, 7, 12, 0, 0)
    expect(bucketFor(at, "day").key).toBe("2026-01-07")
    expect(bucketFor(at, "week").key).toBe("2026-01-05")
  })
})

describe("the rollup rules", () => {
  test("only complete snapshots make a bucket", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({ sessionID: "a" }),
        snapshot({ sessionID: "b", isComplete: false }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series).toHaveLength(1)
    expect(series[0]?.sessionCount).toBe(1)
    // The excluded count says what was left out.
    expect(series[0]?.excludedIncompleteSessions).toBe(1)
  })

  test("the excluded count is the bucket's own, not the scope's", () => {
    // The defect: every bucket carried the scope-wide count of the
    // incomplete sessions, so a bucket that left out nothing still reported
    // the project's incomplete sessions.
    const day1 = Date.UTC(2026, 0, 5, 10, 0, 0)
    const day2 = Date.UTC(2026, 0, 6, 10, 0, 0)
    const series = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({ sessionID: "a", firstObservedAt: day1 }),
        snapshot({ sessionID: "b", firstObservedAt: day2 }),
        // two incomplete sessions, both first observed on the second day
        snapshot({ sessionID: "c", firstObservedAt: day2, isComplete: false }),
        snapshot({ sessionID: "d", firstObservedAt: day2, isComplete: false }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series).toHaveLength(2)
    // The first day left nothing out.
    expect(series[0]?.bucketKey).toBe("2026-01-05")
    expect(series[0]?.excludedIncompleteSessions).toBe(0)
    // The second day left out its own two.
    expect(series[1]?.bucketKey).toBe("2026-01-06")
    expect(series[1]?.excludedIncompleteSessions).toBe(2)
  })

  test("an incomplete session is counted in the bucket its time falls into", () => {
    // The count follows the session's own first-observed time, not the
    // order the sessions were read in.
    const series = rollupSeries({
      granularity: "week",
      snapshots: [
        snapshot({ sessionID: "a", firstObservedAt: Date.UTC(2026, 0, 5, 10) }),
        snapshot({ sessionID: "b", firstObservedAt: Date.UTC(2026, 0, 12, 10) }),
        snapshot({ sessionID: "c", firstObservedAt: Date.UTC(2026, 0, 13, 10), isComplete: false }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series).toHaveLength(2)
    expect(series[0]?.bucketKey).toBe("2026-01-05")
    expect(series[0]?.excludedIncompleteSessions).toBe(0)
    expect(series[1]?.bucketKey).toBe("2026-01-12")
    expect(series[1]?.excludedIncompleteSessions).toBe(1)
  })

  test("the cost mean leaves out the sessions whose cost is unresolved", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({ sessionID: "a", turnCost: 2 }),
        snapshot({ sessionID: "b", turnCost: 4, zeroCostTokenTurns: 3 }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    // The unresolved session contributes no cost, so the mean is 2, not 3.
    expect(series[0]?.meanTotalCost).toBeCloseTo(2, 10)
    expect(series[0]?.excludedCostSessions).toBe(1)
  })

  test("the token fields are summed", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({ sessionID: "a", inputTokens: 10, cachedTokens: 20, outputTokens: 30, reasoningTokens: 40 }),
        snapshot({ sessionID: "b", inputTokens: 1, cachedTokens: 2, outputTokens: 3, reasoningTokens: 4 }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    const tokens = series[0]?.tokens
    expect(tokens?.input).toBe(11)
    expect(tokens?.cached).toBe(22)
    expect(tokens?.output).toBe(33)
    expect(tokens?.reasoning).toBe(44)
    expect(tokens?.columnBackedTurnTokens).toBe(110)
  })

  test("the cache-write-inclusive total is unavailable when a value is missing", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({ sessionID: "a", cacheWriteTokens: 50 }),
        snapshot({ sessionID: "b", cacheWriteTokens: 50, cacheWriteMissingTurns: 1 }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series[0]?.tokens.totalTurnTokens).toBeNull()
    // The column-backed subtotal is still there: 400 tokens per session.
    expect(series[0]?.tokens.columnBackedTurnTokens).toBe(800)
    expect(series[0]?.tokens.cacheWriteMissingTurns).toBe(1)
  })

  test("the cached-input ratio comes from the summed input, not from averaged ratios", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [
        // a small session, mostly uncached
        snapshot({ sessionID: "a", inputTokens: 900, cachedTokens: 100 }),
        // a large session, mostly cached
        snapshot({ sessionID: "b", inputTokens: 100, cachedTokens: 900 }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    // Summed: 1000 cached out of 2000 = 0.5. The average of the two ratios
    // would be (0.1 + 0.9) / 2 = 0.5 too, but the weighted value is 0.5 only
    // because the sizes happen to match here. The other case shows the
    // difference.
    expect(series[0]?.cachedInputRatio).toBeCloseTo(0.5, 10)

    const lopsided = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({ sessionID: "a", inputTokens: 9900, cachedTokens: 100 }),
        snapshot({ sessionID: "b", inputTokens: 10, cachedTokens: 90 }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    // Summed: 190 cached out of 10100. An average of the ratios would be
    // (0.01 + 0.9) / 2 = 0.455, which overstates the cached share.
    expect(lopsided[0]?.cachedInputRatio).toBeCloseTo(190 / 10100, 10)
  })

  test("a session with no turns has no token denominator", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [snapshot({ sessionID: "a", turnCount: 0, inputTokens: 0, cachedTokens: 0 })],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series[0]?.tokens.columnBackedTurnTokens).toBeNull()
    expect(series[0]?.tokens.totalTurnTokens).toBeNull()
    expect(series[0]?.tokens.sessionsWithoutTurns).toBe(1)
    expect(series[0]?.cachedInputRatio).toBeNull()
  })

  test("the smell and nudge counts are summed", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({
          sessionID: "a",
          contextBombCount: 1,
          thrashLoopCount: 2,
          cacheCliffCount: 3,
          nudgeCount: 4,
          nudgeEligibleCount: 2,
          nudgeRecurrenceCount: 1,
        }),
        snapshot({
          sessionID: "b",
          contextBombCount: 5,
          thrashLoopCount: 6,
          cacheCliffCount: 7,
          nudgeCount: 8,
          nudgeEligibleCount: 2,
          nudgeRecurrenceCount: 1,
        }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series[0]?.smells).toEqual({ contextBombs: 6, thrashLoops: 8, cacheCliffs: 10 })
    expect(series[0]?.nudges.count).toBe(12)
    expect(series[0]?.nudges.eligible).toBe(4)
    // Two recurrences over four eligible nudges.
    expect(series[0]?.nudges.sameTriggerRecurrences).toBeCloseTo(0.5, 10)
  })

  test("the recurrence is null when no nudge is eligible", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [snapshot({ nudgeCount: 3, nudgeEligibleCount: 0, nudgeRecurrenceCount: 0 })],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series[0]?.nudges.sameTriggerRecurrences).toBeNull()
  })

  test("the nudge count is unavailable when the setting is disabled or unknown", () => {
    const disabled = rollupSeries({
      granularity: "day",
      snapshots: [snapshot({ nudgesEnabled: false, nudgeCount: 2, nudgeEligibleCount: 1 })],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(disabled[0]?.nudges.enabled).toBe(false)
    expect(disabled[0]?.nudges.count).toBeNull()

    const unknown = rollupSeries({
      granularity: "day",
      snapshots: [snapshot({ nudgesEnabled: null, nudgeCount: 2, nudgeEligibleCount: 1 })],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(unknown[0]?.nudges.enabled).toBeNull()
    expect(unknown[0]?.nudges.count).toBeNull()

    // A mixed bucket has no single setting either.
    const mixed = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({ sessionID: "a", nudgesEnabled: true }),
        snapshot({ sessionID: "b", nudgesEnabled: false }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(mixed[0]?.nudges.enabled).toBeNull()
  })

  test("the blame share is averaged only across the sessions that have one", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({ sessionID: "a", blameTopOriginShare: 0.4, blameTopOriginName: "shell" }),
        snapshot({ sessionID: "b", blameTopOriginShare: 0.6, blameTopOriginName: "shell" }),
        // no eligible billed input: no share to average in
        snapshot({ sessionID: "c" }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series[0]?.blame?.topOriginShare).toBeCloseTo(0.5, 10)
    expect(series[0]?.blame?.sessions).toBe(2)
    expect(series[0]?.blame?.topOrigin).toBe("shell")
  })

  test("a bucket with no blame at all has none", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [snapshot()],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series[0]?.blame).toBeNull()
  })

  test("the trap signatures count the findings and the distinct sessions apart", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [snapshot({ sessionID: "a" }), snapshot({ sessionID: "b" })],
      trapsBySession: new Map([
        ["a", [{ sessionID: "a", kind: "thrash_loop", signature: "sh fail.sh", occurrences: 3 }]],
        ["b", [{ sessionID: "b", kind: "thrash_loop", signature: "sh fail.sh", occurrences: 1 }]],
      ]),
      pairsBySession: new Map(),
    })
    expect(series[0]?.traps).toHaveLength(1)
    // Four findings, two distinct sessions: two different questions.
    expect(series[0]?.traps[0]?.occurrences).toBe(4)
    expect(series[0]?.traps[0]?.sessionCount).toBe(2)
    expect(series[0]?.traps[0]?.sessionIDs).toEqual(["a", "b"])
  })

  test("the spend is grouped from the per-turn pair rows", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [snapshot({ sessionID: "a" }), snapshot({ sessionID: "b" })],
      trapsBySession: new Map(),
      pairsBySession: new Map([
        [
          "a",
          [
            { sessionID: "a", agent: "build", providerID: "p", modelID: "m1", turnCost: 3, turnCount: 2 },
            { sessionID: "a", agent: "plan", providerID: "p", modelID: "m2", turnCost: 1, turnCount: 1 },
          ],
        ],
        [
          "b",
          [{ sessionID: "b", agent: "build", providerID: "p", modelID: "m1", turnCost: 4, turnCount: 3 }],
        ],
      ]),
    })
    expect(series[0]?.spendByPair).toHaveLength(2)
    const build = series[0]?.spendByPair.find((p) => p.agent === "build")
    expect(build?.turnCost).toBe(7)
    // The share is of the bucket's turn cost: 7 of 8.
    expect(build?.share).toBeCloseTo(7 / 8, 10)
    expect(build?.sessionIDs).toEqual(["a", "b"])
  })

  test("the reverted cost is null until a revert row exists", () => {
    const none = rollupSeries({
      granularity: "day",
      snapshots: [snapshot({ revertCount: 0, revertedCost: 0 })],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(none[0]?.reverts.wastedCost).toBeNull()

    const some = rollupSeries({
      granularity: "day",
      snapshots: [snapshot({ revertCount: 1, revertedCost: 2.5 })],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(some[0]?.reverts.wastedCost).toBeCloseTo(2.5, 10)
  })

  test("the buckets come out in time order", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [
        snapshot({ sessionID: "c", firstObservedAt: Date.UTC(2026, 0, 7) }),
        snapshot({ sessionID: "a", firstObservedAt: Date.UTC(2026, 0, 5) }),
        snapshot({ sessionID: "b", firstObservedAt: Date.UTC(2026, 0, 6) }),
      ],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series.map((b) => b.bucketKey)).toEqual(["2026-01-05", "2026-01-06", "2026-01-07"])
  })

  test("an empty scope makes no buckets", () => {
    const series = rollupSeries({
      granularity: "day",
      snapshots: [],
      trapsBySession: new Map(),
      pairsBySession: new Map(),
    })
    expect(series).toEqual([])
  })
})
