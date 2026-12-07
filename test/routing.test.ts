import { describe, expect, test } from "bun:test"
import { routingTable } from "../src/domain/rules/routing.ts"
import type { SessionSummary } from "../src/domain/entities/trace.ts"

function summary(sessionID: string, agent: string, model: string, over: Partial<SessionSummary> = {}): SessionSummary {
  return {
    sessionID,
    agent,
    modelID: model,
    source: "opencode",
    timeCreated: 0,
    timeUpdated: 0,
    steps: 10,
    cost: 0.05,
    auxCost: 0,
    compactionCost: 0,
    input: 0,
    cached: 0,
    output: 0,
    children: 0,
    lastActivity: 0,
    outcome: "succeeded",
    tokens: undefined as never,
    ...over,
  } as SessionSummary
}

describe("routing notes", () => {
  test("a pairing that costs more per token than the agent's cheapest paid tier gets a price note", () => {
    // Same price per token for all three: the difference is context size.
    const rows = routingTable([
      summary("s1", "build", "cheap", { steps: 10, cost: 0.01, input: 100_000, cached: 0 }),
      summary("s2", "build", "cheap", { steps: 10, cost: 0.01, input: 100_000, cached: 0 }),
      summary("s3", "build", "pricey", { steps: 10, cost: 0.05, input: 100_000, cached: 0 }),
      summary("s4", "build", "pricey", { steps: 10, cost: 0.05, input: 100_000, cached: 0 }),
    ])
    const pricey = rows.find((r) => r.model === "pricey")
    expect(pricey?.priceNote).toContain("cheapest paid tier")
    expect(pricey?.contextNote).toBeUndefined()
    expect(rows.find((r) => r.model === "cheap")?.priceNote).toBeUndefined()
  })

  test("a pairing that sends much more context per step than the agent's median gets a context note, not a price note", () => {
    // Identical price per token ($0.01 / 100k tokens = $0.10 per million):
    // only the context per step differs, so the price note must stay silent.
    const rows = routingTable([
      summary("s1", "build", "small", { steps: 10, cost: 0.001, input: 10_000, cached: 0 }),
      summary("s2", "build", "small", { steps: 10, cost: 0.001, input: 10_000, cached: 0 }),
      summary("s3", "build", "big", { steps: 10, cost: 0.01, input: 100_000, cached: 0 }),
      summary("s4", "build", "big", { steps: 10, cost: 0.01, input: 100_000, cached: 0 }),
    ])
    const big = rows.find((r) => r.model === "big")
    expect(big?.contextNote).toContain("driven by context")
    expect(big?.contextNote).toContain("10000 tokens per step")
    expect(big?.priceNote).toBeUndefined()
    expect(rows.find((r) => r.model === "small")?.contextNote).toBeUndefined()
  })

  test("a row can carry both a price note and a context note", () => {
    const rows = routingTable([
      summary("s1", "build", "cheap", { steps: 10, cost: 0.001, input: 10_000, cached: 0 }),
      summary("s2", "build", "cheap", { steps: 10, cost: 0.001, input: 10_000, cached: 0 }),
      summary("s3", "build", "both", { steps: 10, cost: 0.1, input: 200_000, cached: 0 }),
      summary("s4", "build", "both", { steps: 10, cost: 0.1, input: 200_000, cached: 0 }),
    ])
    const both = rows.find((r) => r.model === "both")
    expect(both?.priceNote).toBeDefined()
    expect(both?.contextNote).toBeDefined()
  })

  test("a free tier is never the price baseline: the ratio against zero is meaningless", () => {
    const rows = routingTable([
      // free: zero cost, so it is not a paid baseline
      summary("s1", "build", "free", { steps: 10, cost: 0, input: 100_000, cached: 0 }),
      summary("s2", "build", "free", { steps: 10, cost: 0, input: 100_000, cached: 0 }),
      summary("s3", "build", "paid", { steps: 10, cost: 0.01, input: 100_000, cached: 0 }),
      summary("s4", "build", "paid", { steps: 10, cost: 0.01, input: 100_000, cached: 0 }),
    ])
    const free = rows.find((r) => r.model === "free")
    const paid = rows.find((r) => r.model === "paid")
    expect(free?.priceNote).toBeUndefined()
    // the paid tier is the baseline, so it never flags itself
    expect(paid?.priceNote).toBeUndefined()
  })

  test("cost per step decomposes exactly into context per step times price per million", () => {
    const rows = routingTable([
      summary("s1", "build", "m", { steps: 10, cost: 0.02, input: 100_000, cached: 0 }),
    ])
    const row = rows[0]
    expect(row?.tokens).toBe(100_000)
    expect(row?.avgContextPerStep).toBe(10_000)
    expect(row?.costPerMillionTokens).toBeCloseTo(0.02 / 100_000 * 1e6, 6)
    expect(row?.costPerStep).toBeCloseTo((row?.avgContextPerStep ?? 0) * (row?.costPerMillionTokens ?? 0) / 1e6, 12)
  })

  test("billed tokens count cache reads as well as uncached input", () => {
    const rows = routingTable([
      summary("s1", "build", "m", { steps: 10, cost: 0.02, input: 40_000, cached: 60_000 }),
    ])
    expect(rows[0]?.tokens).toBe(100_000)
    expect(rows[0]?.avgContextPerStep).toBe(10_000)
  })

  test("a pairing with no tokens has no price per million", () => {
    const rows = routingTable([summary("s1", "build", "m", { steps: 10, cost: 0.02, input: 0, cached: 0 })])
    expect(rows[0]?.costPerMillionTokens).toBeUndefined()
  })
})

describe("routing grouping", () => {
  test("a session falls back to its latest turn's agent and model when the session row has none", () => {
    const rows = routingTable([
      summary("s1", "", "", { lastAgent: "build", lastModel: "real-model", steps: 10, cost: 0.01 }),
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.agent).toBe("build")
    expect(rows[0]?.model).toBe("real-model")
  })

  test("the latest turn's model wins over the session row's model", () => {
    // lastAgent/lastModel come from the newest turn: the session is
    // attributed to the pairing it ended on.
    const rows = routingTable([
      summary("s1", "build", "session-model", { lastAgent: "build", lastModel: "latest-model" }),
    ])
    expect(rows[0]?.model).toBe("latest-model")
  })

  test("a session with no model anywhere is dropped, not labelled 'unknown'", () => {
    const rows = routingTable([
      summary("s1", "build", "real", { steps: 10, cost: 0.01 }),
      summary("s2", "", "", { steps: 5000, cost: 36.23 }),
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.model).toBe("real")
    expect(rows.some((r) => r.model === "unknown")).toBe(false)
    // the dropped session's spend does not appear in any row
    expect(rows.reduce((sum, r) => sum + r.cost, 0)).toBeCloseTo(0.01, 10)
  })

  test("success rate is undefined when no session in the group has a settled outcome", () => {
    const rows = routingTable([
      summary("s1", "build", "m", { outcome: undefined }),
      summary("s2", "build", "m", { outcome: undefined }),
    ])
    expect(rows[0]?.successRate).toBeUndefined()
  })

  test("success rate counts only settled outcomes", () => {
    const rows = routingTable([
      summary("s1", "build", "m", { outcome: "succeeded" }),
      summary("s2", "build", "m", { outcome: "failed" }),
      summary("s3", "build", "m", { outcome: undefined }),
    ])
    expect(rows[0]?.successRate).toBeCloseTo(0.5, 10)
  })
})
