// The metrics API: the session series of a directory, the rule marker
// endpoint, and the guards that keep a foreign page from writing either.

import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MetricsController } from "../src/presentation/controllers/metrics-controller.ts"
import { BuildMetricsUseCase, RecordRuleMarkerUseCase } from "../src/application/use-cases/metrics.ts"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"
import { emptyTokens } from "../src/domain/entities/trace.ts"

const dir = mkdtempSync(join(tmpdir(), "tokentrail-metrics-api-"))

const request = (method: "GET" | "POST", path: string, query = "", body?: unknown) => ({
  method,
  path,
  body,
  query: new URLSearchParams(query),
})

describe("the metrics API", () => {
  test("a missing directory is a bad request", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "no-dir.db"))
    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )
    const response = await controller.handle(request("GET", "/api/metrics"))
    expect(response.status).toBe(400)
    await repo.close()
  })

  test("an unknown directory is not found", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "unknown-dir.db"))
    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )
    const response = await controller.handle(request("GET", "/api/metrics", "directory=/nope"))
    expect(response.status).toBe(404)
    await repo.close()
  })

  test("an unsupported granularity is a bad request", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "granularity.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )

    // session, day and week are the three supported granularities.
    for (const granularity of ["session", "day", "week"]) {
      const response = await controller.handle(
        request("GET", "/api/metrics", `directory=/work/demo&granularity=${granularity}`),
      )
      expect(response.status).toBe(200)
      expect((response.json as { granularity: string }).granularity).toBe(granularity)
    }

    // Anything else is a bad request: a silently substituted axis would
    // mislabel every point on it.
    for (const granularity of ["hour", "month", "sessions"]) {
      const response = await controller.handle(
        request("GET", "/api/metrics", `directory=/work/demo&granularity=${granularity}`),
      )
      expect(response.status).toBe(400)
    }

    // An empty granularity means "no choice", which is the session series.
    const empty = await controller.handle(
      request("GET", "/api/metrics", "directory=/work/demo&granularity="),
    )
    expect(empty.status).toBe(200)
    expect((empty.json as { granularity: string }).granularity).toBe("session")

    // no granularity at all means the session series, as before.
    const ok = await controller.handle(
      request("GET", "/api/metrics", "directory=/work/demo"),
    )
    expect(ok.status).toBe(200)
    expect((ok.json as { granularity: string }).granularity).toBe("session")
    await repo.close()
  })

  test("the day and week series are bucketed, not one point per session", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "rollup.db"))
    // Two sessions on the same UTC day, one on the next day.
    const day1 = Date.UTC(2026, 0, 5, 10, 0, 0)
    const day2 = Date.UTC(2026, 0, 6, 10, 0, 0)
    for (const [id, at] of [["s1", day1], ["s2", day1 + 3600_000], ["s3", day2]] as const) {
      await repo.upsertSession({
        sessionID: id,
        directory: "/work/demo",
        source: "opencode",
        timeCreated: at,
        timeUpdated: at,
      })
      await repo.upsertTurn({
        sessionID: id,
        messageID: `m-${id}`,
        cost: 1,
        tokens: { ...emptyTokens(), input: 100, cacheRead: 50, output: 10 },
        timeStarted: at,
        timeEnded: at + 100,
        seq: 0,
      })
      await repo.recordRun({ sessionID: id, status: "succeeded", time: at + 200 })
    }

    const metrics = new BuildMetricsUseCase(repo)
    await metrics.refreshAll()
    const controller = new MetricsController(metrics, new RecordRuleMarkerUseCase(repo), repo)

    const session = await controller.handle(request("GET", "/api/metrics", "directory=/work/demo"))
    const sessionJson = session.json as {
      granularity: string
      series: unknown[]
      buckets: unknown[]
      pointCount: number
    }
    expect(sessionJson.granularity).toBe("session")
    expect(sessionJson.series).toHaveLength(3)
    expect(sessionJson.pointCount).toBe(3)
    // At session granularity there are no buckets.
    expect(sessionJson.buckets).toHaveLength(0)

    const day = await controller.handle(
      request("GET", "/api/metrics", "directory=/work/demo&granularity=day"),
    )
    const dayJson = day.json as {
      granularity: string
      buckets: {
        bucketKey: string
        sessionCount: number
        meanTotalCost: number | null
        cachedInputRatio: number | null
        tokens: { totalTurnTokens: number | null; columnBackedTurnTokens: number | null }
      }[]
      series: unknown[]
      pointCount: number
    }
    expect(dayJson.granularity).toBe("day")
    // The session points are not repeated in the bucket series.
    expect(dayJson.series).toHaveLength(0)
    expect(dayJson.pointCount).toBe(2)
    expect(dayJson.buckets).toHaveLength(2)
    expect(dayJson.buckets[0]?.bucketKey).toBe("2026-01-05")
    expect(dayJson.buckets[0]?.sessionCount).toBe(2)
    expect(dayJson.buckets[1]?.bucketKey).toBe("2026-01-06")
    expect(dayJson.buckets[1]?.sessionCount).toBe(1)
    // The cost is the mean over the sessions whose cost is resolved.
    expect(dayJson.buckets[0]?.meanTotalCost).toBeCloseTo(1, 10)
    // The ratio comes from the summed cached and uncached input.
    expect(dayJson.buckets[0]?.cachedInputRatio).toBeCloseTo(100 / 300, 10)
    // The tokens are summed.
    expect(dayJson.buckets[0]?.tokens.totalTurnTokens).toBe(320)

    const week = await controller.handle(
      request("GET", "/api/metrics", "directory=/work/demo&granularity=week"),
    )
    const weekJson = week.json as {
      granularity: string
      buckets: { bucketKey: string; sessionCount: number }[]
    }
    expect(weekJson.granularity).toBe("week")
    // 2026-01-05 is a Monday, so both days fall in the same week.
    expect(weekJson.buckets).toHaveLength(1)
    expect(weekJson.buckets[0]?.bucketKey).toBe("2026-01-05")
    expect(weekJson.buckets[0]?.sessionCount).toBe(3)
    await repo.close()
  })

  test("the day and week series are bucketed, not one point per session", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "rollup.db"))
    // Two sessions on the same UTC day, one on the next day.
    const day1 = Date.UTC(2026, 0, 5, 10, 0, 0)
    const day2 = Date.UTC(2026, 0, 6, 10, 0, 0)
    for (const [id, at] of [["s1", day1], ["s2", day1 + 3600_000], ["s3", day2]] as const) {
      await repo.upsertSession({
        sessionID: id,
        directory: "/work/demo",
        source: "opencode",
        timeCreated: at,
        timeUpdated: at,
      })
      await repo.upsertTurn({
        sessionID: id,
        messageID: `m-${id}`,
        cost: 1,
        tokens: { ...emptyTokens(), input: 100, cacheRead: 50, output: 10 },
        timeStarted: at,
        timeEnded: at + 100,
        seq: 0,
      })
      await repo.recordRun({ sessionID: id, status: "succeeded", time: at + 200 })
    }

    const metrics = new BuildMetricsUseCase(repo)
    await metrics.refreshAll()
    const controller = new MetricsController(metrics, new RecordRuleMarkerUseCase(repo), repo)

    const session = await controller.handle(request("GET", "/api/metrics", "directory=/work/demo"))
    const sessionJson = session.json as { series: unknown[]; buckets: unknown[]; granularity: string }
    expect(sessionJson.granularity).toBe("session")
    expect(sessionJson.series).toHaveLength(3)
    // At session granularity there are no buckets.
    expect(sessionJson.buckets).toHaveLength(0)

    const day = await controller.handle(
      request("GET", "/api/metrics", "directory=/work/demo&granularity=day"),
    )
    const dayJson = day.json as {
      granularity: string
      buckets: { bucketKey: string; sessionCount: number; meanTotalCost: number | null }[]
      series: unknown[]
    }
    expect(dayJson.granularity).toBe("day")
    // The session points are not repeated in the bucket series.
    expect(dayJson.series).toHaveLength(0)
    expect(dayJson.buckets).toHaveLength(2)
    expect(dayJson.buckets[0]?.bucketKey).toBe("2026-01-05")
    expect(dayJson.buckets[0]?.sessionCount).toBe(2)
    expect(dayJson.buckets[1]?.bucketKey).toBe("2026-01-06")
    expect(dayJson.buckets[1]?.sessionCount).toBe(1)
    // The cost is the mean over the sessions whose cost is resolved.
    expect(dayJson.buckets[0]?.meanTotalCost).toBeCloseTo(1, 10)

    const week = await controller.handle(
      request("GET", "/api/metrics", "directory=/work/demo&granularity=week"),
    )
    const weekJson = week.json as {
      granularity: string
      buckets: { bucketKey: string; sessionCount: number }[]
    }
    expect(weekJson.granularity).toBe("week")
    // 2026-01-05 is a Monday, so both days fall in the same week.
    expect(weekJson.buckets).toHaveLength(1)
    expect(weekJson.buckets[0]?.bucketKey).toBe("2026-01-05")
    expect(weekJson.buckets[0]?.sessionCount).toBe(3)
    await repo.close()
  })

  test("the query is parsed exactly: the raw directory, not a project key", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "query.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/my project",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )

    const response = await controller.handle(
      request("GET", "/api/metrics", "directory=%2Fwork%2Fmy+project"),
    )
    expect(response.status).toBe(200)
    expect((response.json as { scope: { directory: string } }).scope.directory).toBe("/work/my project")
    await repo.close()
  })

  test("a malformed marker body is a bad request", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "bad-body.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )

    // no body at all
    expect((await controller.handle(request("POST", "/api/metrics/markers"))).status).toBe(400)
    // a body that is not an object
    expect(
      (await controller.handle(request("POST", "/api/metrics/markers", "", "a string"))).status,
    ).toBe(400)
    expect(
      (await controller.handle(request("POST", "/api/metrics/markers", "", ["an", "array"]))).status,
    ).toBe(400)
    // a missing label
    expect(
      (await controller.handle(request("POST", "/api/metrics/markers", "", { directory: "/work/demo" })))
        .status,
    ).toBe(400)
    // a missing directory
    expect(
      (await controller.handle(request("POST", "/api/metrics/markers", "", { ruleLabel: "rule" })))
        .status,
    ).toBe(400)
    // an empty label
    expect(
      (
        await controller.handle(
          request("POST", "/api/metrics/markers", "", { directory: "/work/demo", ruleLabel: "  " }),
        )
      ).status,
    ).toBe(400)
    await repo.close()
  })

  test("a successful marker is created with a server timestamp", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "create-marker.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )

    const before = Date.now()
    const response = await controller.handle(
      request("POST", "/api/metrics/markers", "", { directory: "/work/demo", ruleLabel: "smaller excerpts" }),
    )
    const after = Date.now()

    expect(response.status).toBe(201)
    const json = response.json as { markerID: string; directory: string; ruleLabel: string; markedAt: number }
    expect(json.directory).toBe("/work/demo")
    expect(json.ruleLabel).toBe("smaller excerpts")
    expect(json.markerID).toBeTruthy()
    // the server stamps the time, not the caller
    expect(json.markedAt).toBeGreaterThanOrEqual(before)
    expect(json.markedAt).toBeLessThanOrEqual(after)

    // the marker is stored and shows up in the series
    const series = await controller.handle(request("GET", "/api/metrics", "directory=/work/demo"))
    expect((series.json as { markers: unknown[] }).markers).toHaveLength(1)
    await repo.close()
  })

  test("a marker for an unknown directory is not found", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "marker-unknown.db"))
    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )
    const response = await controller.handle(
      request("POST", "/api/metrics/markers", "", { directory: "/nope", ruleLabel: "rule" }),
    )
    expect(response.status).toBe(404)
    await repo.close()
  })

  test("an unknown marker id is not found", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "marker-id.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )
    const response = await controller.handle(
      request("GET", "/api/metrics", "directory=/work/demo&markerId=marker-nope"),
    )
    expect(response.status).toBe(404)
    await repo.close()
  })

  test("a directory beyond the 500-session cap is still known", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "cap.db"))
    // 501 sessions in one directory: `listSessions()` stops at 500
    for (let i = 0; i < 501; i++) {
      await repo.upsertSession({
        sessionID: `s${i}`,
        directory: i === 500 ? "/work/late" : "/work/demo",
        source: "opencode",
        timeCreated: 1000 + i,
        timeUpdated: 2000 + i,
      })
    }

    expect((await repo.listSessions()).length).toBe(500)
    const directories = await repo.listKnownDirectories()
    expect(directories.sort()).toEqual(["/work/demo", "/work/late"])

    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )
    // the directory that only appears past the cap is still valid
    const response = await controller.handle(request("GET", "/api/metrics", "directory=/work/late"))
    expect(response.status).toBe(200)

    const marker = await controller.handle(
      request("POST", "/api/metrics/markers", "", { directory: "/work/late", ruleLabel: "rule" }),
    )
    expect(marker.status).toBe(201)
    await repo.close()
  })

  test("the controller matches only its own paths", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "matches.db"))
    const controller = new MetricsController(
      new BuildMetricsUseCase(repo),
      new RecordRuleMarkerUseCase(repo),
      repo,
    )
    expect(controller.matches(request("GET", "/api/metrics"))).toBe(true)
    expect(controller.matches(request("POST", "/api/metrics/markers"))).toBe(true)
    expect(controller.matches(request("GET", "/api/metrics/markers"))).toBe(false)
    expect(controller.matches(request("POST", "/api/metrics"))).toBe(false)
    expect(controller.matches(request("GET", "/api/overview"))).toBe(false)
    await repo.close()
  })

  test("the series reports one point per stored session", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "series.db"))
    await repo.upsertSession({
      sessionID: "s1",
      directory: "/work/demo",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await repo.upsertTurn({
      sessionID: "s1",
      messageID: "m1",
      cost: 0.5,
      tokens: { ...emptyTokens(), input: 1000, cacheRead: 300, output: 200, reasoning: 50 },
      timeStarted: 1000,
      timeEnded: 1500,
      seq: 0,
    })
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 2000 })

    const metrics = new BuildMetricsUseCase(repo)
    await metrics.refreshAll()

    const controller = new MetricsController(metrics, new RecordRuleMarkerUseCase(repo), repo)
    const response = await controller.handle(request("GET", "/api/metrics", "directory=/work/demo"))
    const json = response.json as {
      granularity: string
      pointCount: number
      sessionCount: number
      series: { sessionID: string; complete: boolean; metrics: { totalCost: number; cachedInputRatio: number } }[]
    }
    expect(json.granularity).toBe("session")
    expect(json.pointCount).toBe(1)
    expect(json.sessionCount).toBe(1)
    expect(json.series[0]?.complete).toBe(true)
    expect(json.series[0]?.metrics.totalCost).toBeCloseTo(0.5, 10)
    expect(json.series[0]?.metrics.cachedInputRatio).toBeCloseTo(300 / 1300, 10)
    await repo.close()
  })
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
