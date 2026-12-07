import { describe, expect, test } from "bun:test"
import { findCacheCliffs, findContextBombs, findThrashLoops } from "../src/domain/rules/smells.ts"
import { emptyTokens, type ToolCall, type Turn } from "../src/domain/entities/trace.ts"
import { CONTEXT_BOMB_SEVERE, CONTEXT_BOMB_THRESHOLD } from "../src/domain/entities/smell.ts"

// The stored tool output is truncated to 80,000 characters before it is
// analyzed, and estimateTokens() counts 4 characters per token. So the
// largest output the smell rules can ever see is 20,000 estimated tokens.
const MAX_STORED_OUTPUT_CHARS = 80_000
const MAX_DETECTABLE_TOKENS = MAX_STORED_OUTPUT_CHARS / 4

function turn(messageID: string, input: number, cached: number): Turn {
  return {
    sessionID: "s1",
    messageID,
    cost: 0,
    tokens: { ...emptyTokens(), input, cacheRead: cached },
    seq: 0,
  }
}

function toolCall(toolID: string, name: string, over: Partial<ToolCall> = {}): ToolCall {
  return { sessionID: "s1", messageID: "m1", toolID, name, status: "failed", seq: 0, ...over } as ToolCall
}

describe("Context Bomb", () => {
  test("flags a shell output over 8k estimated tokens", () => {
    const bombs = findContextBombs([toolCall("t1", "bash", { status: "success", outputText: "x".repeat(40_000) })])
    expect(bombs).toHaveLength(1)
    expect(bombs[0]?.severity).toBe("medium") // 10k tokens is under the 15k severe bar
    if (bombs[0]?.kind === "context_bomb") expect(bombs[0].evidence.outputTokens).toBe(10_000)
  })
  test("ignores small outputs and unfinished calls", () => {
    expect(findContextBombs([toolCall("t1", "bash", { status: "success", outputText: "small" })])).toHaveLength(0)
    expect(findContextBombs([toolCall("t1", "bash", { status: "called", outputText: "x".repeat(40_000) })])).toHaveLength(0)
  })
  test("the severe bar is above the medium bar and below the detection ceiling", () => {
    expect(CONTEXT_BOMB_SEVERE).toBeGreaterThan(CONTEXT_BOMB_THRESHOLD)
    // the whole point of the threshold: a "high" bomb must be reachable at all
    expect(CONTEXT_BOMB_SEVERE).toBeLessThan(MAX_DETECTABLE_TOKENS)
  })
  test("an output above the severe bar is high, and one at it is medium", () => {
    // the rule is a strict comparison, so the bar itself is still medium
    const atBar = findContextBombs([
      toolCall("t1", "bash", { status: "success", outputText: "x".repeat(CONTEXT_BOMB_SEVERE * 4) }),
    ])
    expect(atBar[0]?.severity).toBe("medium")
    const aboveBar = findContextBombs([
      toolCall("t1", "bash", { status: "success", outputText: "x".repeat((CONTEXT_BOMB_SEVERE + 1) * 4) }),
    ])
    expect(aboveBar[0]?.severity).toBe("high")
  })
  test("the largest storable output is high, so the severe bar is reachable", () => {
    // an output at the truncation cap: 80,000 characters is 20,000 tokens
    const bombs = findContextBombs([
      toolCall("t1", "bash", { status: "success", outputText: "x".repeat(MAX_STORED_OUTPUT_CHARS) }),
    ])
    expect(bombs).toHaveLength(1)
    expect(bombs[0]?.severity).toBe("high")
    if (bombs[0]?.kind === "context_bomb") expect(bombs[0].evidence.outputTokens).toBe(MAX_DETECTABLE_TOKENS)
  })
})

describe("Thrash Loop", () => {
  test("flags 3 consecutive failing shell calls", () => {
    const calls = [
      toolCall("t1", "bash", { inputSummary: "pnpm test" }),
      toolCall("t2", "bash", { inputSummary: "pnpm test --silent" }),
      toolCall("t3", "bash", { inputSummary: "pnpm test" }),
    ]
    const loops = findThrashLoops(calls)
    expect(loops).toHaveLength(1)
    if (loops[0]?.kind === "thrash_loop") expect(loops[0].evidence.calls).toHaveLength(3)
  })
  test("flags repeated identical commands even when they succeed", () => {
    const calls = [
      toolCall("t1", "bash", { status: "success", inputSummary: "cat package.json" }),
      toolCall("t2", "bash", { status: "success", inputSummary: "cat package.json" }),
      toolCall("t3", "bash", { status: "success", inputSummary: "cat package.json" }),
    ]
    const loops = findThrashLoops(calls)
    expect(loops).toHaveLength(1)
    if (loops[0]?.kind === "thrash_loop") expect(loops[0].detail).toContain("cat package.json")
  })
  test("an exit code in the output counts as a failure", () => {
    const calls = [
      toolCall("t1", "shell", { status: "success", inputSummary: "sh failing.sh", outputText: "(no output)Exit code: 3" }),
      toolCall("t2", "shell", { status: "success", inputSummary: "sh failing.sh", outputText: "(no output)Exit code: 3" }),
      toolCall("t3", "shell", { status: "success", inputSummary: "sh failing.sh", outputText: "(no output)Exit code: 3" }),
    ]
    expect(findThrashLoops(calls)).toHaveLength(1)
  })
  test("a growing run reports once, at its maximal window", () => {
    const calls = [
      toolCall("t1", "shell", { status: "success", inputSummary: "sh failing.sh", outputText: "Exit code: 3" }),
      toolCall("t2", "shell", { status: "success", inputSummary: "sh failing.sh", outputText: "Exit code: 3" }),
      toolCall("t3", "shell", { status: "success", inputSummary: "sh failing.sh", outputText: "Exit code: 3" }),
      toolCall("t4", "shell", { status: "success", inputSummary: "sh failing.sh", outputText: "Exit code: 3" }),
    ]
    const loops = findThrashLoops(calls)
    expect(loops).toHaveLength(1)
    if (loops[0]?.kind === "thrash_loop") expect(loops[0].evidence.calls).toHaveLength(4)
  })
  test("a completed read breaks the run", () => {
    const calls = [
      toolCall("t1", "bash", { inputSummary: "pnpm test" }),
      toolCall("t2", "bash", { inputSummary: "pnpm test" }),
      toolCall("t3", "read", { status: "success", inputSummary: "src/a.ts" }),
      toolCall("t4", "bash", { inputSummary: "pnpm test" }),
    ]
    expect(findThrashLoops(calls)).toHaveLength(0)
  })
  test("two failures are not a loop", () => {
    expect(findThrashLoops([toolCall("t1", "bash"), toolCall("t2", "bash")])).toHaveLength(0)
  })
})

describe("Cache Cliff", () => {
  test("flags a >50% drop in cached ratio with a large enough prompt", () => {
    const turns = [
      turn("m1", 100, 9900), // 99% cached
      turn("m2", 9000, 1000), // 10% cached
    ]
    const cliff = findCacheCliffs(turns)
    expect(cliff?.kind).toBe("cache_cliff")
    if (cliff?.kind === "cache_cliff") expect(cliff.evidence.messageID).toBe("m2")
  })
  test("ignores small prompts and small deltas", () => {
    expect(findCacheCliffs([turn("m1", 10, 90), turn("m2", 90, 10)])).toBeUndefined() // tiny prompt
    expect(findCacheCliffs([turn("m1", 100, 9000), turn("m2", 2000, 8000)])).toBeUndefined() // small drop
  })
})
