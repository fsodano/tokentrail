import { describe, expect, test } from "bun:test"
import { computeBlame, BLAME_WINDOW_DEFAULT } from "../src/domain/rules/blame.ts"
import { emptyTokens, type Compaction, type ToolCall, type Turn } from "../src/domain/entities/trace.ts"

function turn(messageID: string, seq: number, input: number, cached = 0): Turn {
  return {
    sessionID: "s1",
    messageID,
    cost: 0,
    tokens: { ...emptyTokens(), input, cacheRead: cached },
    seq,
  }
}

function toolCall(toolID: string, messageID: string, chars: number, over: Partial<ToolCall> = {}): ToolCall {
  return { sessionID: "s1", messageID, toolID, name: "shell", status: "success", outputText: "x".repeat(chars), seq: 0, ...over } as ToolCall
}

describe("Context Blame", () => {
  test("attributes the window's billed input to a lingering dump", () => {
    // 10 steps; a 40k-char dump (10k est tokens) lands in step 1 and lingers
    const turns = Array.from({ length: 10 }, (_, i) => turn(`m${i + 1}`, i + 1, 5000, 5000))
    const calls = [toolCall("t1", "m1", 40_000)]
    const blame = computeBlame(turns, calls, [])

    expect(blame.windowSteps).toBe(BLAME_WINDOW_DEFAULT)
    expect(blame.totalBilled).toBe(9 * 10_000)
    // the dump is carried into all 9 window steps (it precedes the window)
    expect(blame.items[0]?.contributionTokens).toBe(90_000)
    expect(blame.items[0]?.firstSeenStep).toBe(1)
    expect(blame.headline).toContain("100% of the last 9 steps")
  })

  test("a dump inside the window only counts for later steps", () => {
    const turns = Array.from({ length: 10 }, (_, i) => turn(`m${i + 1}`, i + 1, 5000, 5000))
    const calls = [toolCall("t1", "m5", 40_000)] // window = steps 2..10, dump at window pos 4
    const blame = computeBlame(turns, calls, [])
    expect(blame.items[0]?.contributionTokens).toBe(10_000 * 5) // steps 6..10 re-bill it
    expect(blame.items[0]?.firstSeenStep).toBe(5)
    expect(blame.headline).toContain("Step 5")
  })

  test("outputs before the window are attributed to every window step", () => {
    const turns = Array.from({ length: 12 }, (_, i) => turn(`m${i + 1}`, i + 1, 2000))
    const calls = [toolCall("t1", "m2", 8_000)] // 2k est tokens, before window (steps 4..12)
    const blame = computeBlame(turns, calls, [])
    expect(blame.items[0]?.contributionTokens).toBe(2_000 * 9)
  })

  test("compaction resets blame to the current segment only", () => {
    const turns = Array.from({ length: 10 }, (_, i) => turn(`m${i + 1}`, i + 1, 5000, 5000))
    const calls = [toolCall("t1", "m1", 40_000)]
    const compactions: Compaction[] = [{ sessionID: "s1", eventID: "c1", seq: 5, timeEnded: 1 }]
    const blame = computeBlame(turns, calls, compactions)
    // current segment is m6..m10; the pre-compaction dump is no longer in context
    expect(blame.items).toHaveLength(0)
    expect(blame.totalBilled).toBe(5 * 10_000)
  })

  test("multiple origins share the blame, sorted worst-first", () => {
    const turns = Array.from({ length: 10 }, (_, i) => turn(`m${i + 1}`, i + 1, 5000, 5000))
    const calls = [toolCall("t1", "m1", 40_000), toolCall("t2", "m2", 20_000)]
    const blame = computeBlame(turns, calls, [])
    expect(blame.items[0]?.toolID).toBe("t1")
    expect(blame.items[1]?.toolID).toBe("t2")
    expect(blame.attributedTotal).toBe(90_000 + 40_000)
  })
})
