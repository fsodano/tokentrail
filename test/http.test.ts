import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildContainer, type Container, type RuntimeContext } from "../src/composition/container.ts"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"
import { projectKey } from "../src/presentation/links.ts"

const dir = mkdtempSync(join(tmpdir(), "tokentrail-http-"))
const PORT = 46219
const dbPath = join(dir, "traces.db")
const key = projectKey("/work/tokentrail")

function fakeCtx(): RuntimeContext {
  return {
    app: { version: "test" },
    options: { port: PORT, dbPath },
    location: { directory: dir },
    event: {
      subscribe: function (): AsyncIterable<unknown> {
        return {
          [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }),
        } as AsyncIterable<unknown>
      },
    },
    model: { list: async () => [] },
    vcs: { status: async () => [] },
    session: {
      prompt: async () => undefined,
      context: async () => [],
      instructions: {
        entry: {
          put: async () => undefined,
          remove: async () => undefined,
        },
      },
    },
    command: { transform: async () => undefined },
  }
}

const get = async (path: string): Promise<{ status: number; type: string; body: string }> => {
  const response = await fetch(`http://127.0.0.1:${PORT}${path}`)
  return { status: response.status, type: response.headers.get("content-type") ?? "", body: await response.text() }
}

const json = async (path: string): Promise<any> => JSON.parse((await get(path)).body)

let container: Container

beforeAll(async () => {
  container = await buildContainer(fakeCtx())
  const seed = await SqliteTraceRepository.open(dbPath)
  await seed.upsertSession({
    sessionID: "ses_1",
    title: "Fix the build",
    directory: "/work/tokentrail",
    source: "opencode",
    timeCreated: 1000,
    timeUpdated: 2000,
  })
  await seed.upsertSession({
    sessionID: "ses_2",
    title: "Other project",
    directory: "/work/other",
    source: "opencode",
    timeCreated: 1000,
    timeUpdated: 3000,
  })
  await seed.close()
})

afterAll(async () => {
  await container.dispose()
})

describe("the dashboard serves deep links", () => {
  test("every page path answers with the dashboard, unknown paths do not", async () => {
    for (const path of ["/", "/overview", "/session/ses_1", `/project/${key}`]) {
      const page = await get(path)
      expect(page.status).toBe(200)
      expect(page.type).toContain("text/html")
      expect(page.body).toContain("window.TT")
      // the route table is injected, not left as a placeholder
      expect(page.body).not.toContain("__TT_ROUTES__")
    }

    const missing = await get("/not-a-page")
    expect(missing.status).toBe(404)
    expect(missing.type).toContain("application/json")

    // API paths keep answering with JSON
    const api = await get("/api/sessions")
    expect(api.type).toContain("application/json")
  })

  test("the api hands out canonical links for sessions, projects and the overview", async () => {
    const sessions = await json("/api/sessions")
    expect(sessions.server.baseUrl).toBe(`http://localhost:${PORT}`)

    const session = sessions.sessions.find((s: any) => s.sessionID === "ses_1")
    expect(session.url).toBe(`http://localhost:${PORT}/session/ses_1`)
    expect(session.path).toBe("/session/ses_1")
    expect(session.project.key).toBe(key)
    expect(session.project.url).toBe(`http://localhost:${PORT}/project/${key}`)

    const projects = await json("/api/projects")
    expect(projects.projects.length).toBe(2)
    const project = projects.projects.find((p: any) => p.directory === "/work/tokentrail")
    expect(project.name).toBe("tokentrail")
    expect(project.key).toBe(key)
    expect(project.path).toBe(`/project/${key}`)
    expect(project.url).toBe(`http://localhost:${PORT}/project/${key}`)
    expect(project.sessions).toBe(1)

    const analysis = await json("/api/sessions/ses_1")
    expect(analysis.url).toBe(`http://localhost:${PORT}/session/ses_1`)
    expect(analysis.project.key).toBe(key)

    const overview = await json("/api/overview")
    expect(overview.url).toBe(`http://localhost:${PORT}/overview`)
    const row = overview.sessions.find((s: any) => s.sessionID === "ses_1")
    expect(row.url).toBe(`http://localhost:${PORT}/session/ses_1`)
  })

  test("the overview carries the per-turn spend series next to the routing table", async () => {
    // Two attributions of the same spend: `routing` bills a whole session to
    // the pair of its latest turn, `perTurnSpend` bills every turn to the
    // pair it ran on. The new key is additive: nothing was removed or
    // renamed.
    const overview = await json("/api/overview")
    expect(Array.isArray(overview.routing)).toBe(true)
    expect(Array.isArray(overview.perTurnSpend)).toBe(true)
    for (const row of overview.perTurnSpend as any[]) {
      expect(typeof row.agent).toBe("string")
      expect(typeof row.modelID).toBe("string")
      expect(typeof row.turnCost).toBe("number")
      expect(typeof row.turnCount).toBe("number")
      expect(typeof row.sessions).toBe("number")
      // the share is a fraction, or null when the total turn cost is zero
      expect(row.share === null || (row.share >= 0 && row.share <= 1)).toBe(true)
    }
  })
})

describe("the metrics API over HTTP", () => {
  const post = async (
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
    // the host the request is sent to: it decides the Host header the guard
    // compares the origin against
    host = `127.0.0.1:${PORT}`,
  ): Promise<{ status: number; body: string }> => {
    const response = await fetch(`http://${host}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
    return { status: response.status, body: await response.text() }
  }

  test("the session series answers with the directory's points", async () => {
    const response = await get(`/api/metrics?directory=${encodeURIComponent("/work/tokentrail")}`)
    expect(response.status).toBe(200)
    const body = JSON.parse(response.body)
    expect(body.granularity).toBe("session")
    expect(body.scope.directory).toBe("/work/tokentrail")
  })

  test("a missing directory is a bad request and an unknown one is not found", async () => {
    expect((await get("/api/metrics")).status).toBe(400)
    expect((await get(`/api/metrics?directory=${encodeURIComponent("/nope")}`)).status).toBe(404)
  })

  test("the day and week granularities answer with buckets", async () => {
    for (const granularity of ["day", "week"]) {
      const response = await get(
        `/api/metrics?directory=${encodeURIComponent("/work/tokentrail")}&granularity=${granularity}`,
      )
      expect(response.status).toBe(200)
      const body = JSON.parse(response.body)
      expect(body.granularity).toBe(granularity)
      // The session points and the buckets are alternatives: a bucket series
      // carries no session points.
      expect(body.series).toEqual([])
      expect(Array.isArray(body.buckets)).toBe(true)
    }
  })

  test("an unsupported granularity is a bad request", async () => {
    const response = await get(
      `/api/metrics?directory=${encodeURIComponent("/work/tokentrail")}&granularity=hour`,
    )
    expect(response.status).toBe(400)
  })

  test("a malformed marker body is a bad request", async () => {
    const missing = await post("/api/metrics/markers", { ruleLabel: "rule" })
    expect(missing.status).toBe(400)
    const bad = await post("/api/metrics/markers", { directory: "/work/tokentrail" })
    expect(bad.status).toBe(400)
  })

  test("a valid marker is created", async () => {
    const response = await post("/api/metrics/markers", {
      directory: "/work/tokentrail",
      ruleLabel: "request smaller file excerpts",
    })
    expect(response.status).toBe(201)
    const body = JSON.parse(response.body)
    expect(body.ruleLabel).toBe("request smaller file excerpts")
    expect(body.directory).toBe("/work/tokentrail")
    expect(typeof body.markedAt).toBe("number")

    // the marker shows up in the series and can be compared against
    const series = await get(`/api/metrics?directory=${encodeURIComponent("/work/tokentrail")}&markerId=${body.markerID}`)
    expect(series.status).toBe(200)
    const seriesBody = JSON.parse(series.body)
    expect(seriesBody.markers).toHaveLength(1)
    expect(seriesBody.comparison?.status).toBe("descriptive_only")
  })

  test("a marker for an unknown directory is not found", async () => {
    const response = await post("/api/metrics/markers", { directory: "/nope", ruleLabel: "rule" })
    expect(response.status).toBe(404)
  })

  test("a marker post without a JSON content type is refused", async () => {
    const response = await fetch(`http://127.0.0.1:${PORT}/api/metrics/markers`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ directory: "/work/tokentrail", ruleLabel: "rule" }),
    })
    expect(response.status).toBe(415)
  })

  test("a marker post from a foreign origin is refused", async () => {
    const response = await post(
      "/api/metrics/markers",
      { directory: "/work/tokentrail", ruleLabel: "rule" },
      { origin: "https://evil.example" },
    )
    expect(response.status).toBe(403)
  })

  test("a post from the dashboard's own origin is allowed", async () => {
    // the browser sends the dashboard's own origin, port included: a guard
    // that compared against a fixed port list would refuse the page's own
    // requests and break the patch button
    for (const host of [`localhost:${PORT}`, `127.0.0.1:${PORT}`]) {
      const response = await post(
        "/api/metrics/markers",
        { directory: "/work/tokentrail", ruleLabel: "own origin" },
        { origin: `http://${host}` },
        host,
      )
      expect(response.status).toBe(201)
    }
  })

  test("a post from another local port is refused", async () => {
    // a page served from http://localhost:9999 is a different origin from
    // the dashboard, even though it is on this machine: it must not be able
    // to move a marker into a live session
    const response = await post(
      "/api/metrics/markers",
      { directory: "/work/tokentrail", ruleLabel: "other port" },
      { origin: "http://localhost:9999" },
    )
    expect(response.status).toBe(403)
  })

  test("a patch post from a foreign origin is refused too", async () => {
    const response = await post("/api/patch", { sessionID: "ses_1" }, { origin: "https://evil.example" })
    expect(response.status).toBe(403)
  })

  test("a patch post from another local port is refused too", async () => {
    const response = await post("/api/patch", { sessionID: "ses_1" }, { origin: "http://localhost:9999" })
    expect(response.status).toBe(403)
  })

  test("a patch post from the dashboard's own origin still reaches the controller", async () => {
    // the page's own patch request must not be blocked by the new guard
    const response = await post(
      "/api/patch",
      { sessionID: "ses_1" },
      { origin: `http://127.0.0.1:${PORT}` },
    )
    expect(response.status).not.toBe(403)
    expect(response.status).not.toBe(415)
  })

  test("a post without an origin is allowed", async () => {
    // the local CLI sends no Origin header
    const response = await post("/api/metrics/markers", { directory: "/work/tokentrail", ruleLabel: "cli rule" })
    expect(response.status).toBe(201)
  })
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
