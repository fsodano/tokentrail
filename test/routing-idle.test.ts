// The routing table's success rate, and what a `session.idle` event does to
// it.
//
// The routing table counts a session as settled when its outcome is
// `succeeded` or `failed`. `session.idle` is a session-state signal, not a
// run outcome, so it must not move that column.

import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"
import { OpencodeV2Ingestion } from "../src/infrastructure/opencode/ingestion.ts"
import { routingTable } from "../src/domain/rules/routing.ts"
import { emptyTokens } from "../src/domain/entities/trace.ts"

const dir = mkdtempSync(join(tmpdir(), "tokentrail-routing-"))

const event = (type: string, created: number, sessionID: string) => ({
  type,
  id: `ev-${type}-${created}-${sessionID}`,
  created,
  data: { sessionID },
})

describe("the routing success rate and the idle event", () => {
  test("a session that succeeded and then went idle still counts as settled", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "routing.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    // two sessions on the same agent and model: one succeeds, one fails
    for (const [sessionID, outcome] of [
      ["s1", "succeeded"],
      ["s2", "failed"],
    ] as const) {
      await repo.upsertSession({
        sessionID,
        directory: "/work/demo",
        source: "opencode",
        timeCreated: 1000,
        timeUpdated: 2000,
      })
      await repo.upsertTurn({
        sessionID,
        messageID: "m1",
        agent: "build",
        providerID: "anthropic",
        modelID: "claude",
        cost: 0.1,
        tokens: { ...emptyTokens(), input: 100, output: 20 },
        timeStarted: 1000,
        timeEnded: 1500,
        seq: 0,
      })
      await ingestion.handle(event("session.execution.started", 1000, sessionID))
      await ingestion.handle(event(`session.execution.${outcome}`, 2000, sessionID))
    }

    const before = routingTable(await repo.listSessions())
    expect(before).toHaveLength(1)
    // one of the two sessions succeeded
    expect(before[0]?.successRate).toBeCloseTo(0.5, 10)

    // the successful session goes idle: that is a session-state signal and
    // must not un-settle it
    await ingestion.handle(event("session.idle", 3000, "s1"))

    const after = routingTable(await repo.listSessions())
    expect(after).toHaveLength(1)
    // the success rate is unchanged: a settled session that goes idle is
    // still a settled session
    expect(after[0]?.successRate).toBeCloseTo(0.5, 10)
    expect(after[0]?.sessions).toBe(2)

    // and the session row still says it succeeded
    expect((await repo.getSession("s1"))?.outcome).toBe("succeeded")
    await repo.close()
  })

  test("an idle-only session is not settled: its success rate stays unknown", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "routing-idle.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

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
      agent: "build",
      providerID: "anthropic",
      modelID: "claude",
      cost: 0.1,
      tokens: { ...emptyTokens(), input: 100, output: 20 },
      timeStarted: 1000,
      timeEnded: 1500,
      seq: 0,
    })
    await ingestion.handle(event("session.idle", 2000, "s1"))

    const rows = routingTable(await repo.listSessions())
    expect(rows).toHaveLength(1)
    // no settled outcome anywhere means "still running", not "always failed"
    expect(rows[0]?.successRate).toBeUndefined()
    await repo.close()
  })
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
