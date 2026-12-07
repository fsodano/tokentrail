import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildContainer, type RuntimeContext } from "../src/composition/container.ts"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"
import { emptyTokens } from "../src/domain/entities/trace.ts"

const dir = mkdtempSync(join(tmpdir(), "tokentrail-ctr-"))
const PORT = 46119

function fakeCtx(dbPath: string): RuntimeContext {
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

async function healthy(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`)
    return res.ok
  } catch {
    return false
  }
}

async function waitForHealth(port: number, timeoutMs = 6000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await healthy(port)) return true
    await Bun.sleep(100)
  }
  return false
}

describe("container lifecycle", () => {
  test("a disposed instance frees the UI port and waiting instances rebind", async () => {
    const first = await buildContainer(fakeCtx(join(dir, "a.db")))
    expect(first.ui?.port).toBe(PORT)
    expect(await healthy(PORT)).toBe(true)

    // a second instance on the same port must not steal it, but it waits
    const second = await buildContainer(fakeCtx(join(dir, "b.db")))
    expect(second.ui?.port).toBe(PORT)
    expect(await healthy(PORT)).toBe(true)

    // dispose the first: the surviving instance must take the port over, or
    // the dashboard stays down after every project switch
    await first.dispose()
    expect(await waitForHealth(PORT)).toBe(true)

    // a third instance still returns a handle instead of crashing
    const third = await buildContainer(fakeCtx(join(dir, "c.db")))
    expect(third.ui?.port).toBe(PORT)

    await third.dispose()
    await second.dispose()
  })

  test("enabled:false builds an inert container: no db file, no ui server", async () => {
    const dbPath = join(dir, "disabled.db")
    const container = await buildContainer({ ...fakeCtx(dbPath), options: { port: PORT, dbPath, enabled: false } })
    expect(container.ui).toBeUndefined()
    await container.dispose()
    expect(existsSync(dbPath)).toBe(false)
  })

  test("a .tokentrail-disable marker in the project opts out too", async () => {
    writeFileSync(join(dir, ".tokentrail-disable"), "")
    try {
      const dbPath = join(dir, "marker.db")
      const container = await buildContainer(fakeCtx(dbPath))
      expect(container.ui).toBeUndefined()
      await container.dispose()
      expect(existsSync(dbPath)).toBe(false)
    } finally {
      rmSync(join(dir, ".tokentrail-disable"))
    }
  })

  test("the metric snapshots are refreshed after the cost repair, not before", async () => {
    const dbPath = join(dir, "repair-order.db")
    // a session whose turn was stored without a cost: the startup repair
    // prices it, and the snapshot must carry the repaired number.
    const seed = await SqliteTraceRepository.open(dbPath)
    await seed.upsertSession({
      sessionID: "s1",
      directory: dir,
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await seed.upsertTurn({
      sessionID: "s1",
      messageID: "m1",
      providerID: "anthropic",
      modelID: "claude-test",
      cost: 0,
      tokens: { ...emptyTokens(), input: 1000, output: 200 },
      timeStarted: 1000,
      timeEnded: 1500,
      seq: 0,
    })
    await seed.recordRun({ sessionID: "s1", status: "succeeded", time: 2000 })
    await seed.close()

    const container = await buildContainer({
      ...fakeCtx(dbPath),
      model: {
        list: async () => [
          {
            id: "claude-test",
            providerID: "anthropic",
            cost: { input: 2, output: 10, cache_read: 0.2, cache_write: 2.5 },
          },
        ],
      },
    })
    try {
      // the startup chain is: repair the costs, then refresh the snapshots
      const deadline = Date.now() + 8000
      let snapshot: { turnCost: number } | undefined
      while (Date.now() < deadline) {
        const repo = await SqliteTraceRepository.open(dbPath)
        snapshot = await repo.getMetricSnapshot("s1")
        await repo.close()
        if (snapshot && snapshot.turnCost > 0) break
        await Bun.sleep(100)
      }
      expect(snapshot).toBeDefined()
      // the repaired cost is in the snapshot: the refresh ran after the repair
      expect(snapshot?.turnCost).toBeGreaterThan(0)
    } finally {
      await container.dispose()
    }
  })

  test("the metrics API is served by the container", async () => {
    const dbPath = join(dir, "metrics-api.db")
    const container = await buildContainer(fakeCtx(dbPath))
    try {
      const seed = await SqliteTraceRepository.open(dbPath)
      await seed.upsertSession({
        sessionID: "ses_1",
        directory: "/work/tokentrail",
        source: "opencode",
        timeCreated: 1000,
        timeUpdated: 2000,
      })
      await seed.recordRun({ sessionID: "ses_1", status: "succeeded", time: 2000 })
      await seed.close()

      const response = await fetch(`http://127.0.0.1:${PORT}/api/metrics?directory=${encodeURIComponent("/work/tokentrail")}`)
      expect(response.status).toBe(200)
      const json = (await response.json()) as { granularity: string; scope: { directory: string } }
      expect(json.granularity).toBe("session")
      expect(json.scope.directory).toBe("/work/tokentrail")
    } finally {
      await container.dispose()
    }
  })
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
