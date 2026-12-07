import { describe, expect, test } from "bun:test"
import { computeDelta, splitSegments } from "../src/domain/rules/delta.ts"
import { emptyTokens, type Compaction, type ToolCall, type Turn } from "../src/domain/entities/trace.ts"

let seq = 0
function turn(messageID: string, over: Partial<Turn> = {}): Turn {
  return {
    sessionID: "s1",
    messageID,
    cost: over.cost ?? 0,
    tokens: over.tokens ?? emptyTokens(),
    seq: over.seq ?? ++seq,
    ...over,
  }
}

function toolCall(toolID: string, messageID: string, outputText: string, over: Partial<ToolCall> = {}): ToolCall {
  return {
    sessionID: "s1",
    messageID,
    toolID,
    name: "bash",
    status: "success",
    outputText,
    seq: 0,
    ...over,
  } as ToolCall
}

describe("Tool Context Delta", () => {
  test("an output in step N lingers through every later step and is re-billed each time", () => {
    const turns = [turn("m1", { seq: 1 }), turn("m2", { seq: 2 }), turn("m3", { seq: 3 }), turn("m4", { seq: 4 })]
    // 4000-char output ≈ 1000 tokens, issued in the first step
    const calls = [toolCall("t1", "m1", "x".repeat(4000))]
    const delta = computeDelta(turns, calls, [], 3e-6)

    expect(delta.deltas).toHaveLength(1)
    const d = delta.deltas[0]
    expect(d?.outputTokens).toBe(1000)
    expect(d?.lingerTurns).toBe(3)
    expect(d?.cumulativeTokens).toBe(3000)
    expect(d?.cumulativeCostUsd).toBeCloseTo(3000 * 3e-6, 10)
  })

  test("an output in the last step lingers 0 turns", () => {
    const turns = [turn("m1", { seq: 1 }), turn("m2", { seq: 2 })]
    const calls = [toolCall("t1", "m2", "y".repeat(400))]
    const d = computeDelta(turns, calls, []).deltas[0]
    expect(d?.lingerTurns).toBe(0)
    expect(d?.cumulativeTokens).toBe(0)
  })

  test("a compaction resets lingering: earlier outputs stop re-billing after history rewrite", () => {
    const turns = [turn("m1", { seq: 1 }), turn("m2", { seq: 2 }), turn("m3", { seq: 3 }), turn("m4", { seq: 4 })]
    const compactions: Compaction[] = [{ sessionID: "s1", eventID: "c1", seq: 3, timeEnded: 1 }]
    const calls = [toolCall("t1", "m1", "z".repeat(4000))]
    const d = computeDelta(turns, calls, compactions).deltas[0]
    // two segments: [m1,m2,m3] and [m4]. The m1 call lingers only through m2,m3.
    expect(splitSegments(turns, compactions)).toHaveLength(2)
    expect(d?.lingerTurns).toBe(2)
    expect(d?.cumulativeTokens).toBe(2000)
  })

  test("polluters sort worst-first and unfinished calls are skipped", () => {
    const turns = [turn("m1", { seq: 1 }), turn("m2", { seq: 2 }), turn("m3", { seq: 3 })]
    const calls = [
      toolCall("t1", "m1", "a".repeat(8000)),
      toolCall("t2", "m2", "b".repeat(4000)),
      toolCall("t3", "m2", "c".repeat(8000), { status: "called" }),
    ]
    const delta = computeDelta(turns, calls, [])
    expect(delta.polluters[0]?.toolID).toBe("t1")
    expect(delta.polluters[0]?.cumulativeTokens).toBe(4000) // 2000 est × 2 later steps
    expect(delta.polluters[1]?.toolID).toBe("t2")
    expect(delta.polluters.some((d) => d.toolID === "t3")).toBe(false)
  })
})

describe("segment tool calls", () => {
  test("a segment carries the tool calls its visible turns issued", () => {
    const turns = [turn("m1", { seq: 1 }), turn("m2", { seq: 2 }), turn("m3", { seq: 3 })]
    const calls = [
      toolCall("t1", "m1", "a".repeat(400)),
      toolCall("t2", "m2", "b".repeat(400)),
      toolCall("t3", "m2", "c".repeat(400)),
    ]
    const delta = computeDelta(turns, calls, [])
    const segment = delta.segments[0]
    expect(segment?.toolCalls.map((c) => c.toolID)).toEqual(["t1", "t2", "t3"])
  })

  test("a call whose message is not one of the segment's turns is skipped", () => {
    const turns = [turn("m1", { seq: 1 }), turn("m2", { seq: 2 })]
    // m0 predates the visible history
    const calls = [toolCall("t0", "m0", "x".repeat(400)), toolCall("t1", "m1", "y".repeat(400))]
    const delta = computeDelta(turns, calls, [])
    const segment = delta.segments[0]
    expect(segment?.toolCalls.map((c) => c.toolID)).toEqual(["t1"])
    expect(segment?.toolCalls.some((c) => c.toolID === "t0")).toBe(false)
    // and the skipped call contributes no delta either
    expect(delta.deltas.some((d) => d.toolID === "t0")).toBe(false)
  })

  test("each segment keeps only the calls of the turns inside it", () => {
    const turns = [turn("m1", { seq: 1 }), turn("m2", { seq: 2 }), turn("m3", { seq: 3 }), turn("m4", { seq: 4 })]
    const compactions: Compaction[] = [{ sessionID: "s1", eventID: "c1", seq: 3, timeEnded: 1 }]
    const calls = [
      toolCall("t1", "m1", "a".repeat(400)),
      toolCall("t2", "m3", "b".repeat(400)),
      toolCall("t3", "m4", "c".repeat(400)),
    ]
    const delta = computeDelta(turns, calls, compactions)
    // the compaction at seq 3 splits the turns into [m1,m2,m3] and [m4]
    expect(delta.segments).toHaveLength(2)
    expect(delta.segments[0]?.turns.map((t) => t.messageID)).toEqual(["m1", "m2", "m3"])
    expect(delta.segments[0]?.toolCalls.map((c) => c.toolID)).toEqual(["t1", "t2"])
    expect(delta.segments[1]?.turns.map((t) => t.messageID)).toEqual(["m4"])
    expect(delta.segments[1]?.toolCalls.map((c) => c.toolID)).toEqual(["t3"])
  })

  test("a call with no output still reaches the segment: the waterfall shows it", () => {
    const turns = [turn("m1", { seq: 1 })]
    const calls = [toolCall("t1", "m1", "", { status: "failed" })]
    const delta = computeDelta(turns, calls, [])
    expect(delta.segments[0]?.toolCalls.map((c) => c.toolID)).toEqual(["t1"])
    // no output means nothing to re-bill, so no delta
    expect(delta.deltas).toHaveLength(0)
  })
})
