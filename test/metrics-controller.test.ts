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

    for (const granularity of ["day", "week"]) {
      const response = await controller.handle(
        request("GET", "/api/metrics", `directory=/work/demo&granularity=${granularity}`),
      )
      expect(response.status).toBe(400)
    }

    const ok = await controller.handle(
      request("GET", "/api/metrics", "directory=/work/demo&granularity=session"),
    )
    expect(ok.status).toBe(200)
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
