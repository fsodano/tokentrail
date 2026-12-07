import { describe, expect, test } from "bun:test"
import { estimateCostUsd, promptSize } from "../src/domain/rules/cost.ts"
import { OpencodePriceProvider } from "../src/infrastructure/opencode/price-provider.ts"
import { OpencodeV2Ingestion } from "../src/infrastructure/opencode/ingestion.ts"
import { emptyTokens, type Session, type Turn } from "../src/domain/entities/trace.ts"
import type { TraceRepository } from "../src/application/ports/trace-repository.ts"

describe("estimateCostUsd", () => {
  const price = { input: 2e-6, output: 1e-5, cacheRead: 2e-7, cacheWrite: 2.5e-6 }

  test("bills uncached input, output plus reasoning, and cache at their own rates", () => {
    const tokens = { input: 1000, output: 100, reasoning: 50, cacheRead: 10_000, cacheWrite: 200 }
    const expected = 1000 * 2e-6 + 150 * 1e-5 + 10_000 * 2e-7 + 200 * 2.5e-6
    expect(estimateCostUsd(tokens, price)).toBeCloseTo(expected, 12)
  })

  test("reasoning tokens bill at the output rate (OpenCode's own math)", () => {
    expect(estimateCostUsd({ ...emptyTokens(), reasoning: 10 }, price)).toBeCloseTo(10 * 1e-5, 12)
  })

  test("prompt size is uncached + cached prompt tokens, output excluded", () => {
    expect(promptSize({ input: 5, output: 99, reasoning: 1, cacheRead: 10, cacheWrite: 2 })).toBe(17)
  })
})

describe("OpencodePriceProvider", () => {
  // OpenCode V2 registry shape: USD per 1M tokens, base entry plus context tiers
  const registry = [
    {
      providerID: "opencode-go",
      id: "glm-5.3-flash",
      cost: [
        { input: 0.15, output: 0.5, cache: { read: 0.03, write: 0 } },
        { tier: { type: "context", size: 200_000 }, input: 0.3, output: 1.0, cache: { read: 0.06, write: 0 } },
      ],
    },
    { providerID: "free", id: "model", cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }] },
    { providerID: "legacy", id: "model", cost: { input: 1, output: 2, cache_read: 0.1, cache_write: 0.2 } },
  ]

  test("reads the V2 tier array and converts per-million to per-token", async () => {
    const prices = new OpencodePriceProvider(async () => registry)
    const base = await prices.priceFor("opencode-go", "glm-5.3-flash")
    expect(base?.input).toBeCloseTo(0.15 / 1e6, 15)
    expect(base?.output).toBeCloseTo(0.5 / 1e6, 15)
    expect(base?.cacheRead).toBeCloseTo(0.03 / 1e6, 15)
    expect(base?.cacheWrite).toBe(0)
  })

  test("selects the context tier the prompt has grown past", async () => {
    const prices = new OpencodePriceProvider(async () => registry)
    expect((await prices.priceFor("opencode-go", "glm-5.3-flash", 10_000))?.input).toBeCloseTo(0.15 / 1e6, 15)
    expect((await prices.priceFor("opencode-go", "glm-5.3-flash", 200_001))?.input).toBeCloseTo(0.3 / 1e6, 15)
  })

  test("legacy flat cost objects still price; zero-cost models price as zero", async () => {
    const prices = new OpencodePriceProvider(async () => registry)
    expect((await prices.priceFor("legacy", "model"))?.input).toBeCloseTo(1 / 1e6, 15)
    expect((await prices.priceFor("free", "model"))?.output).toBe(0)
  })
})

describe("Ingestion cost handling", () => {
  const stored: Turn[] = []
  const sessions: Session[] = []

  function repo(): TraceRepository {
    return {
      listSessions: async () => [],
      getTrace: async () => undefined,
      getSession: async (id) => sessions.find((s) => s.sessionID === id),
      getTurn: async (sessionID, messageID) => stored.find((t) => t.sessionID === sessionID && t.messageID === messageID),
      turnsMissingCost: async () => [],
      turnsMissingCostPage: async () => [],
      updateTurnCost: async () => undefined,
      upsertSession: async (row) => {
        const i = sessions.findIndex((s) => s.sessionID === row.sessionID)
        if (i >= 0) sessions[i] = { ...sessions[i], ...row }
        else sessions.push(row)
      },
      setSessionDirectory: async () => undefined,
      upsertTurn: async (row) => {
        const i = stored.findIndex((t) => t.sessionID === row.sessionID && t.messageID === row.messageID)
        if (i >= 0) stored[i] = { ...stored[i], ...row }
        else stored.push(row)
      },
      recordFirstToken: async () => undefined,
      upsertToolCall: async () => undefined,
      upsertCompaction: async () => undefined,
      upsertAuxUsage: async () => undefined,
      recordRun: async () => undefined,
      recordRevert: async () => undefined,
      recordPrompt: async () => undefined,
      upsertMutation: async () => undefined,
      recordNudge: async () => undefined,
      markNudgesRemoved: async () => undefined,
      listNudges: async () => [],
      recordVcsSnapshot: async () => undefined,
      latestVcsSnapshot: async () => undefined,
      listKnownDirectories: async () => [],
      listSessionPage: async () => [],
      listRuns: async () => [],
      getMetricSnapshot: async () => undefined,
      listMetricSnapshots: async () => [],
      listTrapSignatures: async () => [],
      listSpendPairs: async () => [],
      listSpendPairsForSessions: async () => [],
      listRuleMarkers: async () => [],
      getRuleMarker: async () => undefined,
      saveMetricSnapshot: async () => undefined,
      saveRuleMarker: async () => undefined,
      close: async () => undefined,
    }
  }

  const price = { input: 1e-6, output: 2e-6, cacheRead: 1e-7, cacheWrite: 0 }
  const prices = { priceFor: async () => price, inputPricePerToken: async () => price.input }

  test("a numeric-string cost (branded Money on the public stream) is parsed", async () => {
    const ingestion = new OpencodeV2Ingestion(repo())
    await ingestion.handle({
      type: "session.step.ended",
      created: 1000,
      data: { sessionID: "s", assistantMessageID: "m1", cost: "0.047396556", tokens: { input: 10, output: 5 } },
    } as never)
    expect(stored.find((t) => t.messageID === "m1")?.cost).toBeCloseTo(0.047396556, 12)
  })

  test("a zero-cost step is estimated from tokens and model pricing", async () => {
    const ingestion = new OpencodeV2Ingestion(repo(), prices as never)
    await ingestion.handle({
      type: "session.step.started",
      created: 900,
      data: { sessionID: "s", assistantMessageID: "m2", model: { providerID: "p", id: "m" } },
    } as never)
    await ingestion.handle({
      type: "session.step.ended",
      created: 1000,
      data: {
        sessionID: "s",
        assistantMessageID: "m2",
        cost: 0,
        tokens: { input: 1000, output: 100, reasoning: 50, cache: { read: 10_000, write: 0 } },
      },
    } as never)
    // 1000*1e-6 + (100+50)*2e-6 + 10_000*1e-7
    expect(stored.find((t) => t.messageID === "m2")?.cost).toBeCloseTo(1000 * 1e-6 + 150 * 2e-6 + 10_000 * 1e-7, 12)
  })

  test("a step with a real reported cost is stored verbatim", async () => {
    const ingestion = new OpencodeV2Ingestion(repo(), prices as never)
    await ingestion.handle({
      type: "session.step.started",
      created: 900,
      data: { sessionID: "s", assistantMessageID: "m3", model: { providerID: "p", id: "m" } },
    } as never)
    await ingestion.handle({
      type: "session.step.ended",
      created: 1000,
      data: { sessionID: "s", assistantMessageID: "m3", cost: 0.5, tokens: { input: 9999, output: 9 } },
    } as never)
    expect(stored.find((t) => t.messageID === "m3")?.cost).toBe(0.5)
  })
})
