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
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
