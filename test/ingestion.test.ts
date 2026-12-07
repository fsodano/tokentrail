// Ingestion of the terminal run signals: the idle status, run ordering, and
// the per-run nudge setting.

import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"
import { OpencodeV2Ingestion } from "../src/infrastructure/opencode/ingestion.ts"

const dir = mkdtempSync(join(tmpdir(), "tokentrail-ingest-"))

const event = (type: string, created: number, data: Record<string, unknown> = {}) => ({
  type,
  id: `ev-${type}-${created}`,
  created,
  data: { sessionID: "s1", ...data },
})

describe("OpenCode V2 ingestion: run records", () => {
  test("session.idle is a subscribed event type", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "types.db"))
    const ingestion = new OpencodeV2Ingestion(repo)
    expect(ingestion.eventTypes()).toContain("session.idle")
    await repo.close()
  })

  test("an idle-only session records a terminal run row", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "idle.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    await ingestion.handle(event("session.idle", 5000))

    const runs = await repo.listRuns("s1")
    expect(runs).toHaveLength(1)
    expect(runs[0]?.status).toBe("idle")
    expect(runs[0]?.time).toBe(5000)

    // the session row records the outcome too
    expect((await repo.getSession("s1"))?.outcome).toBe("idle")
    await repo.close()
  })

  test("an idle event does not downgrade a settled session outcome", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "idle-after-success.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    await ingestion.handle(event("session.execution.started", 1000))
    await ingestion.handle(event("session.execution.succeeded", 2000))
    await ingestion.handle(event("session.idle", 3000))

    // the session outcome keeps its run semantics: `session.idle` is a
    // session-state signal, not a run outcome, and the outcome column feeds
    // the routing table's success rate
    expect((await repo.getSession("s1"))?.outcome).toBe("succeeded")

    // the idle run is still recorded: that is what makes the session
    // complete
    const runs = await repo.listRuns("s1")
    expect(runs.map((r) => r.status)).toContain("idle")
    await repo.close()
  })

  test("an idle event does not downgrade a failed session outcome", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "idle-after-failure.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    await ingestion.handle(event("session.execution.started", 1000))
    await ingestion.handle(event("session.execution.failed", 2000))
    await ingestion.handle(event("session.idle", 3000))

    expect((await repo.getSession("s1"))?.outcome).toBe("failed")
    await repo.close()
  })

  test("a start and an end event with the same millisecond keep a defined order", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "same-ms.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    await ingestion.handle(event("session.execution.started", 7000))
    await ingestion.handle(event("session.execution.succeeded", 7000))

    const runs = await repo.listRuns("s1")
    expect(runs).toHaveLength(2)
    // the run order is allocated through the event sequence, so the two rows
    // are distinguishable even though their timestamps are equal
    const orders = runs.map((r) => r.runOrder).sort((a, b) => (a ?? 0) - (b ?? 0))
    expect(orders[0]).not.toBe(orders[1])
    expect(orders[0]).toBe(1)
    expect(orders[1]).toBe(2)
    await repo.close()
  })

  test("a redelivered start event does not duplicate the run row", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "dup.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    await ingestion.handle(event("session.execution.started", 8000))
    await ingestion.handle(event("session.execution.started", 8000))

    const runs = await repo.listRuns("s1")
    expect(runs).toHaveLength(1)
    await repo.close()
  })

  test("the run records whether nudges were enabled", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "nudges-on.db"))
    const ingestion = new OpencodeV2Ingestion(repo, undefined, { nudgesEnabled: true })
    await ingestion.handle(event("session.execution.started", 9000))
    expect((await repo.listRuns("s1"))[0]?.nudgesEnabled).toBe(true)
    await repo.close()
  })

  test("the terminal run carries the same nudge setting as the start", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "nudges-terminal.db"))
    const ingestion = new OpencodeV2Ingestion(repo, undefined, { nudgesEnabled: false })
    await ingestion.handle(event("session.execution.started", 9000))
    await ingestion.handle(event("session.execution.succeeded", 9500))

    const runs = await repo.listRuns("s1")
    expect(runs).toHaveLength(2)
    // every run of the session knows the setting, so the snapshot's
    // nudges_enabled is a real false and not an unknown
    expect(runs.every((r) => r.nudgesEnabled === false)).toBe(true)
    await repo.close()
  })

  test("an idle run carries the nudge setting too", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "nudges-idle.db"))
    const ingestion = new OpencodeV2Ingestion(repo, undefined, { nudgesEnabled: false })
    await ingestion.handle(event("session.idle", 9000))
    expect((await repo.listRuns("s1"))[0]?.nudgesEnabled).toBe(false)
    await repo.close()
  })

  test("a disabled nudge engine is recorded as disabled, not as unknown", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "nudges-off.db"))
    const ingestion = new OpencodeV2Ingestion(repo, undefined, { nudgesEnabled: false })
    await ingestion.handle(event("session.execution.started", 9000))
    expect((await repo.listRuns("s1"))[0]?.nudgesEnabled).toBe(false)
    await repo.close()
  })

  test("a duplicate terminal event keeps the first run order", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "dup-end.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    await ingestion.handle(event("session.execution.succeeded", 10000))
    const first = (await repo.listRuns("s1"))[0]?.runOrder
    await ingestion.handle(event("session.execution.succeeded", 10000))
    const after = (await repo.listRuns("s1"))[0]?.runOrder

    expect(after).toBe(first)
    expect((await repo.listRuns("s1"))).toHaveLength(1)
    await repo.close()
  })

  test("a step without a reported cache-write value stores no cache-write field", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "cache-write.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    // the session row exists, so the turn is readable back
    await repo.upsertSession({
      sessionID: "s1",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await ingestion.handle(
      event("session.step.ended", 2000, {
        assistantMessageID: "m1",
        tokens: { input: 100, output: 20, cache: { read: 5 } },
      }),
    )

    const trace = await repo.getTrace("s1")
    const stored = trace?.turns[0]
    // the stored JSON has no cacheWrite field, so a missing value is
    // reported rather than read as a real zero
    expect(stored?.tokensJSON).not.toContain("cacheWrite")
    expect(stored?.tokens.cacheWrite).toBe(0)
    await repo.close()
  })

  test("a step that reports a cache-write value stores it", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "cache-write-present.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    await repo.upsertSession({
      sessionID: "s1",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await ingestion.handle(
      event("session.step.ended", 2000, {
        assistantMessageID: "m1",
        tokens: { input: 100, output: 20, cache: { read: 5, write: 40 } },
      }),
    )

    const stored = (await repo.getTrace("s1"))?.turns[0]
    expect(stored?.tokensJSON).toContain("cacheWrite")
    expect(stored?.tokens.cacheWrite).toBe(40)
    await repo.close()
  })

  test("a step that reports a zero cache-write value stores the zero", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "cache-write-zero.db"))
    const ingestion = new OpencodeV2Ingestion(repo)

    await repo.upsertSession({
      sessionID: "s1",
      source: "opencode",
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    await ingestion.handle(
      event("session.step.ended", 2000, {
        assistantMessageID: "m1",
        tokens: { input: 100, output: 20, cache: { read: 5, write: 0 } },
      }),
    )

    const stored = (await repo.getTrace("s1"))?.turns[0]
    // a reported zero is a value, not a missing field
    expect(stored?.tokensJSON).toContain("cacheWrite")
    expect(stored?.tokens.cacheWrite).toBe(0)
    await repo.close()
  })
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
