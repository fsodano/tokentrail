import { describe, expect, test } from "bun:test"
import { clusterTraps, type SessionSmells } from "../src/domain/rules/traps.ts"
import type { TokenSmell } from "../src/domain/entities/smell.ts"

const thrash = (cmd: string): TokenSmell => ({
  kind: "thrash_loop",
  severity: "high",
  title: "Thrash loop",
  detail: "",
  evidence: { messageIDs: ["m1"], calls: [{ name: "shell", inputSummary: cmd }] },
})

describe("trap clustering", () => {
  test("totalSessionCost sums each distinct session's cost once, not the last finding's", () => {
    const inputs: SessionSmells[] = [
      { sessionID: "a", title: "A", cost: 0.1, smells: [thrash("pnpm test")] },
      { sessionID: "b", title: "B", cost: 0.3, smells: [thrash("pnpm test")] },
    ]
    const cluster = clusterTraps(inputs).find((c) => c.kind === "thrash_loop" && c.signature === "pnpm test")
    expect(cluster?.occurrences).toBe(2)
    expect(cluster?.totalSessionCost).toBeCloseTo(0.4, 6)
  })

  test("a session with two findings of the same signature contributes its cost once", () => {
    const inputs: SessionSmells[] = [
      { sessionID: "a", cost: 0.2, smells: [thrash("pnpm test"), thrash("pnpm test")] },
      { sessionID: "b", cost: 0.1, smells: [thrash("pnpm test")] },
    ]
    const cluster = clusterTraps(inputs).find((c) => c.signature === "pnpm test")
    expect(cluster?.occurrences).toBe(3)
    expect(cluster?.totalSessionCost).toBeCloseTo(0.3, 6)
  })
})
