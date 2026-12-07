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

describe("routing flag rule", () => {
  test("flags a pairing over 3x the agent's cheapest tier with >= 2 sessions, not one merely ~2x", () => {
    const rows = routingTable([
      summary("s1", "build", "cheap", { steps: 10, cost: 0.01 }), // cost/step 0.001 = the cheapest tier
      summary("s2", "build", "cheap", { steps: 10, cost: 0.01 }),
      summary("s3", "build", "mid", { steps: 10, cost: 0.02 }), // 2x cheapest: under the 3x bar
      summary("s4", "build", "mid", { steps: 10, cost: 0.02 }),
      summary("s5", "build", "premium", { steps: 10, cost: 0.04 }), // 4x cheapest: flagged
      summary("s6", "build", "premium", { steps: 10, cost: 0.04 }),
    ])
    expect(rows.find((r) => r.model === "cheap")?.flag).toBeUndefined()
    expect(rows.find((r) => r.model === "mid")?.flag).toBeUndefined()
    const premium = rows.find((r) => r.model === "premium")
    expect(premium?.costPerStep).toBeCloseTo(0.004, 6)
    expect(premium?.flag).toContain("cheapest observed tier")
  })
})
