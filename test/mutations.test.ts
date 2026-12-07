import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { nearestMutationBefore } from "../src/domain/entities/mutation.ts"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"
import { analyze } from "../src/domain/rules/smells.ts"
import { emptyTokens, type Turn } from "../src/domain/entities/trace.ts"

describe("prompt mutations", () => {
  test("nearestMutationBefore picks the closest mutation strictly before the cliff", () => {
    const t0 = 1_000_000
    const mutations = [
      { id: "a", sessionID: "s", kind: "instructions" as const, time: t0 - 700_000, detail: "old" },
      { id: "b", sessionID: "s", kind: "model" as const, time: t0 - 120_000, detail: "model switched x -> y" },
      { id: "c", sessionID: "s", kind: "config" as const, time: t0 + 5_000 }, // after the cliff: ignored
    ]
    const near = nearestMutationBefore(t0, mutations)
    expect(near?.id).toBe("b")
    // beyond the 10-minute window: nothing
    expect(nearestMutationBefore(t0 - 800_000, mutations)).toBeUndefined()
  })

  test("a cache cliff names the nearest prompt mutation in its detail", () => {
    const t0 = 1_000_000
    const turns: Turn[] = [
      { sessionID: "s", messageID: "m1", cost: 0, tokens: { ...emptyTokens(), input: 100, cacheRead: 9900 }, seq: 1, timeStarted: t0, timeEnded: t0 + 100 },
      { sessionID: "s", messageID: "m2", cost: 0, tokens: { ...emptyTokens(), input: 9000, cacheRead: 1000 }, seq: 2, timeStarted: t0 + 60_000, timeEnded: t0 + 60_100 },
    ]
    const analysis = analyze(
      { sessionID: "s", timeCreated: t0 },
      turns,
      [],
      [],
      { mutations: [{ id: "mut1", sessionID: "s", kind: "model", time: t0 + 30_000, detail: "model switched a -> b" }] },
    )
    const cliff = analysis.smells.find((s) => s.kind === "cache_cliff")
    expect(cliff).toBeDefined()
    expect(cliff?.detail).toContain("30s earlier")
    expect(cliff?.detail).toContain("model switched a -> b")
  })
})

describe("mutation persistence", () => {
  test("session mutations plus recent global ones come back in the trace", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tokentrail-mut-"))
    const repo = await SqliteTraceRepository.open(join(dir, "m.db"))
    const t0 = 1_000_000
    await repo.upsertSession({
      sessionID: "s1",
      source: "opencode",
      timeCreated: t0,
      timeUpdated: t0 + 120_000,
    })
    await repo.upsertMutation({ id: "e1", sessionID: "s1", kind: "instructions", time: t0 + 10_000, detail: "instructions updated" })
    await repo.upsertMutation({ id: "e2", sessionID: "", kind: "config", time: t0 + 20_000, detail: "config changed" })
    await repo.upsertMutation({ id: "e3", sessionID: "", kind: "mcp", time: t0 + 500_000, detail: "way later than the session" })
    await repo.upsertMutation({ id: "e4", sessionID: "", kind: "config", time: t0 - 500_000, detail: "way earlier" })

    const trace = await repo.getTrace("s1")
    const kinds = trace?.mutations.map((m) => m.id).sort()
    expect(kinds).toEqual(["e1", "e2"]) // global events outside the session window are filtered
    await repo.close()
    rmSync(dir, { recursive: true, force: true })
  })
})
