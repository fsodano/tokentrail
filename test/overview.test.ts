import { describe, expect, test } from "bun:test"
import { clusterTraps, type SessionSmells } from "../src/domain/rules/traps.ts"
import { routingTable } from "../src/domain/rules/routing.ts"
import { BuildOverviewUseCase, OVERVIEW_SESSION_LIMIT } from "../src/application/use-cases/overview.ts"
import type { AnalyzeSession } from "../src/application/use-cases/analyze-session.ts"
import type { TraceRepository } from "../src/application/ports/trace-repository.ts"
import type { SessionSummary, TokenUsage } from "../src/domain/entities/trace.ts"
import type { TokenSmell } from "../src/domain/entities/smell.ts"

const thrash = (cmd: string): TokenSmell => ({
  kind: "thrash_loop",
  severity: "high",
  title: "Thrash loop",
  detail: "",
  evidence: { messageIDs: ["m1"], calls: [{ name: "shell", inputSummary: cmd }] },
})

const bomb = (tool: string, summary?: string): TokenSmell => ({
  kind: "context_bomb",
  severity: "high",
  title: "bomb",
  detail: "",
  evidence: { messageID: "m1", toolID: "t", name: tool, outputTokens: 9000, inputSummary: summary },
})

describe("trap clustering", () => {
  test("same habit across sessions collapses into one cluster", () => {
    const inputs: SessionSmells[] = [
      { sessionID: "a", title: "A", cost: 0.1, smells: [thrash("pnpm test"), bomb("shell", "cat big.log")] },
      { sessionID: "b", title: "B", cost: 0.2, smells: [thrash("pnpm test --silent")] },
      { sessionID: "c", title: "C", cost: 0.3, smells: [thrash("pnpm test")] },
    ]
    const clusters = clusterTraps(inputs)
    const thrashClusters = clusters.filter((c) => c.kind === "thrash_loop")
    expect(thrashClusters).toHaveLength(2) // "pnpm test" and "pnpm test --silent" differ
    const main = thrashClusters.find((c) => c.signature === "pnpm test")
    expect(main?.sessions.map((s) => s.sessionID)).toEqual(["a", "c"])
    expect(main?.occurrences).toBe(2)
  })

  test("bombs cluster by tool + summary, cliffs all together", () => {
    const inputs: SessionSmells[] = [
      { sessionID: "a", cost: 0, smells: [bomb("shell", "cat big.log")] },
      { sessionID: "b", cost: 0, smells: [bomb("shell", "cat big.log")] },
      { sessionID: "c", cost: 0, smells: [{ kind: "cache_cliff", severity: "medium", title: "", detail: "", evidence: { messageID: "m", beforeRatio: 0.9, afterRatio: 0.2, promptTokens: 9999 } }] },
      { sessionID: "d", cost: 0, smells: [{ kind: "cache_cliff", severity: "medium", title: "", detail: "", evidence: { messageID: "m", beforeRatio: 0.9, afterRatio: 0.2, promptTokens: 9999 } }] },
    ]
    const clusters = clusterTraps(inputs)
    const cliff = clusters.find((c) => c.kind === "cache_cliff")
    expect(cliff?.sessions).toHaveLength(2)
    expect(clusters.find((c) => c.kind === "context_bomb")?.signature).toBe("shell: cat big.log")
  })
})

const tokens = (over: Partial<TokenUsage> = {}): TokenUsage => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, ...over })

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

describe("routing table", () => {
  test("aggregates per agent+model and explains price and context separately", () => {
    const rows = routingTable([
      // "cheap": $0.01 per 100k tokens ($0.10 per million), 10k tokens/step
      summary("s1", "build", "cheap", { steps: 10, cost: 0.001, input: 100_000, cached: 0, avgFirstTokenMs: 500 }),
      summary("s2", "build", "cheap", { steps: 10, cost: 0.001, input: 100_000, cached: 0, avgFirstTokenMs: 700 }),
      // "premium": the same price per token, 10x the context per step
      summary("s3", "build", "premium", { steps: 10, cost: 0.01, input: 1_000_000, cached: 0, avgFirstTokenMs: 2000, outcome: "succeeded" }),
      summary("s4", "build", "premium", { steps: 10, cost: 0.01, input: 1_000_000, cached: 0, avgFirstTokenMs: 2200 }),
      summary("s5", "review", "premium", { steps: 2, cost: 0.001 }),
    ])
    const premium = rows.find((r) => r.model === "premium" && r.agent === "build")
    expect(premium?.sessions).toBe(2)
    expect(premium?.costPerStep).toBeCloseTo(0.001, 6)
    // same price per token as "cheap", so no price note; 10x the context per
    // step, so the context note names the real cause
    expect(premium?.priceNote).toBeUndefined()
    expect(premium?.contextNote).toContain("driven by context")
    const cheap = rows.find((r) => r.model === "cheap")
    expect(cheap?.priceNote).toBeUndefined()
    expect(cheap?.contextNote).toBeUndefined()
    expect(cheap?.avgFirstTokenMs).toBe(600)
    // single-session agent is never flagged
    expect(rows.find((r) => r.agent === "review")?.priceNote).toBeUndefined()
  })
})

describe("the overview window", () => {
  test("the routing table sees only the sessions the overview analyzes", async () => {
    // The overview slices listSessions() to OVERVIEW_SESSION_LIMIT before it
    // analyzes anything, so the routing table runs on that same window and
    // not on the full repository list.
    const total = OVERVIEW_SESSION_LIMIT + 40
    const summaries = Array.from({ length: total }, (_, i) =>
      summary(`s${i}`, "build", `model-${i}`),
    )
    const repo = {
      listSessions: async () => summaries,
      listSpendPairsForSessions: async () => [],
    } as unknown as TraceRepository
    const analyzeSession = {
      execute: async () => undefined,
    } as unknown as AnalyzeSession

    const overview = await new BuildOverviewUseCase(repo, analyzeSession).execute()
    expect(overview.analyzedSessions).toBe(0)
    // one row per model, and only for the sliced window
    expect(overview.routing).toHaveLength(OVERVIEW_SESSION_LIMIT)
    expect(overview.routing.map((r) => r.model)).not.toContain(`model-${OVERVIEW_SESSION_LIMIT}`)
    // the session count per row is 1: the extra sessions were never seen
    expect(overview.routing[0]?.sessions).toBe(1)
  })
})

describe("the per-turn spend series", () => {
  test("the overview returns the per-turn pairs of the sessions it analyzed", async () => {
    // The overview now carries a second attribution next to the routing
    // table: every turn's own cost, billed to the pair it ran on.
    const summaries = [summary("s1", "build", "m-a"), summary("s2", "build", "m-b")]
    const asked: string[][] = []
    const repo = {
      listSessions: async () => summaries,
      listSpendPairsForSessions: async (ids: string[]) => {
        asked.push(ids)
        return [
          { sessionID: "s1", agent: "build", providerID: "p", modelID: "m-a", turnCost: 0.5, turnCount: 3 },
          { sessionID: "s1", agent: "build", providerID: "p", modelID: "m-b", turnCost: 0.25, turnCount: 1 },
          { sessionID: "s2", agent: "build", providerID: "p", modelID: "m-a", turnCost: 0.25, turnCount: 2 },
        ]
      },
    } as unknown as TraceRepository
    const analyzeSession = {
      execute: async () => undefined,
    } as unknown as AnalyzeSession

    const overview = await new BuildOverviewUseCase(repo, analyzeSession).execute()

    // the pairs are read for the analyzed sessions
    expect(asked).toEqual([["s1", "s2"]])
    expect(overview.perTurnSpend).toHaveLength(2)
    const a = overview.perTurnSpend.find((r) => r.modelID === "m-a")
    expect(a?.turnCost).toBeCloseTo(0.75, 10)
    expect(a?.sessions).toBe(2)
    expect(a?.turnCount).toBe(5)
    expect(a?.share).toBeCloseTo(0.75, 10)
    // the routing table is untouched: it is the whole-session attribution
    expect(overview.routing).toHaveLength(2)
  })

  test("no stored pairs means an empty series, not a zero row", async () => {
    const repo = {
      listSessions: async () => [summary("s1", "build", "m-a")],
      listSpendPairsForSessions: async () => [],
    } as unknown as TraceRepository
    const analyzeSession = {
      execute: async () => undefined,
    } as unknown as AnalyzeSession

    const overview = await new BuildOverviewUseCase(repo, analyzeSession).execute()
    expect(overview.perTurnSpend).toEqual([])
  })
})
