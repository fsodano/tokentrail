import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"
import { emptyTokens, type Session } from "../src/domain/entities/trace.ts"
import { AnalyzeSessionUseCase } from "../src/application/use-cases/analyze-session.ts"
import { BuildAgentsPatchUseCase } from "../src/application/use-cases/build-agents-patch.ts"
import type { PriceProvider } from "../src/application/ports/price-provider.ts"

const dir = mkdtempSync(join(tmpdir(), "tokentrail-"))

const session: Session = {
  sessionID: "s1",
  title: "Fix tests",
  directory: "/work/demo",
  source: "opencode",
  timeCreated: 1000,
  timeUpdated: 2000,
}

function turn(messageID: string, seq: number, over: Partial<Parameters<SqliteTraceRepository["upsertTurn"]>[0]> = {}) {
  return {
    sessionID: "s1",
    messageID,
    cost: 0.01,
    tokens: { ...emptyTokens(), input: 100, output: 20 },
    seq,
    ...over,
  } as Parameters<SqliteTraceRepository["upsertTurn"]>[0]
}

describe("SQLite trace repository", () => {
  test("roundtrip: sessions, turns, tool calls, compactions, seq ordering", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "t1.db"))
    await repo.upsertSession(session)
    await repo.upsertTurn(turn("m1", 0, { timeStarted: 1000 }))
    await repo.upsertTurn(turn("m2", 0, { agent: "plan", modelID: "m2-model", timeStarted: 2000 }))
    await repo.recordFirstToken("s1", "m1", 1500)
    await repo.upsertToolCall({
      sessionID: "s1",
      messageID: "m1",
      toolID: "t1",
      name: "bash",
      status: "failed",
      error: "exit 1",
    })
    await repo.upsertCompaction({ sessionID: "s1", eventID: "c1", reason: "auto", seq: 2, timeEnded: 1234 })

    const trace = await repo.getTrace("s1")
    expect(trace?.session.title).toBe("Fix tests")
    expect(trace?.turns.map((t) => t.messageID)).toEqual(["m1", "m2"]) // seq order
    expect(trace?.turns[0]?.firstTokenLatencyMs).toBe(500)
    expect(trace?.toolCalls[0]?.status).toBe("failed")
    expect(trace?.compactions).toHaveLength(1)

    const summary = (await repo.listSessions()).find((s) => s.sessionID === "s1")
    expect(summary?.steps).toBe(2)
    expect(summary?.cost).toBeCloseTo(0.02, 10)
    expect(summary?.lastAgent).toBe("plan")
    expect(summary?.lastModel).toBe("m2-model")

    // idempotent redelivery: same event again must not duplicate
    await repo.upsertTurn(turn("m1", 0))
    const again = await repo.getTrace("s1")
    expect(again?.turns).toHaveLength(2)

    await repo.close()
  })

  test("backfills a session's directory when session.created was missed", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "t4.db"))
    await repo.upsertSession({ ...session, sessionID: "s4", directory: undefined })
    expect((await repo.listSessions()).find((s) => s.sessionID === "s4")?.directory).toBeUndefined()

    await repo.setSessionDirectory("s4", "/work/late")
    expect((await repo.listSessions()).find((s) => s.sessionID === "s4")?.directory).toBe("/work/late")

    // a known directory is never replaced
    await repo.setSessionDirectory("s4", "/work/other")
    expect((await repo.listSessions()).find((s) => s.sessionID === "s4")?.directory).toBe("/work/late")

    await repo.close()
  })

  test("analysis: reverted spend, delta pricing, smells wired end to end", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "t2.db"))
    await repo.upsertSession({ ...session, sessionID: "s2" })
    await repo.upsertTurn(turn("m1", 0, { sessionID: "s2", cost: 0.05, providerID: "anthropic", modelID: "claude-test" }))
    await repo.upsertTurn(turn("m2", 0, { sessionID: "s2", cost: 0.07, providerID: "anthropic", modelID: "claude-test" }))
    await repo.recordRevert({ sessionID: "s2", kind: "committed", time: 3000, toMessageID: "m1" })
    await repo.upsertToolCall({
      sessionID: "s2",
      messageID: "m2",
      toolID: "t1",
      name: "bash",
      status: "success",
      outputText: "x".repeat(40_000),
    })

    const prices: PriceProvider = { inputPricePerToken: async () => 2e-6, priceFor: async () => undefined }
    const analyze = new AnalyzeSessionUseCase(repo, prices)
    const analysis = await analyze.execute({ sessionID: "s2" })

    expect(analysis?.totals.cost).toBeCloseTo(0.12, 10)
    expect(analysis?.totals.revertedCost).toBeCloseTo(0.07, 10) // m2 was rolled back
    expect(analysis?.smells.some((s) => s.kind === "context_bomb")).toBe(true)
    const bomb = analysis?.smells.find((s) => s.kind === "context_bomb")
    if (bomb && bomb.kind === "context_bomb") expect(bomb.evidence.outputTokens).toBe(10_000)
    expect(analysis?.delta.deltas[0]?.cumulativeCostUsd).toBeDefined()

    const patch = new BuildAgentsPatchUseCase(analyze)
    const built = await patch.execute({ sessionID: "s2" })
    expect(built.ok).toBe(true)
    if (built.ok) expect(built.prompt).toContain("3-line patch")

    const missing = await analyze.execute({ sessionID: "nope" })
    expect(missing).toBeUndefined()

    await repo.close()
  })

  test("patch use case reports clean sessions without a smell", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "t3.db"))
    await repo.upsertSession({ ...session, sessionID: "s3" })
    const prices: PriceProvider = { inputPricePerToken: async () => undefined, priceFor: async () => undefined }
    const analyze = new AnalyzeSessionUseCase(repo, prices)
    const built = await new BuildAgentsPatchUseCase(analyze).execute({ sessionID: "s3" })
    expect(built.ok).toBe(false)
    if (!built.ok) expect(built.reason).toContain("No token smells")
    await repo.close()
  })
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
