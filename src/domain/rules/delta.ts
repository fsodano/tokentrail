import type { ToolCall, Turn, Compaction } from "../entities/trace.ts"
import type { DeltaSegment, SessionDelta, ToolDelta } from "../entities/delta.ts"

export function splitSegments(turns: Turn[], compactions: Compaction[]): DeltaSegment[] {
  const ordered = [...turns].sort(bySeq)
  const marks = compactions
    .map((c) => c.seq)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b)
  const segments: DeltaSegment[] = []
  let current: DeltaSegment = { turns: [], toolCalls: [] }
  for (const turn of ordered) {
    while (marks.length && marks[0] !== undefined && marks[0] < turn.seq) {
      marks.shift()
      if (current.turns.length || current.toolCalls.length) segments.push(current)
      current = { turns: [], toolCalls: [] }
    }
    current.turns.push(turn)
  }
  if (current.turns.length || current.toolCalls.length) segments.push(current)
  return segments
}

export function computeDelta(
  turns: Turn[],
  toolCalls: ToolCall[],
  compactions: Compaction[],
  inputPricePerToken?: number,
): SessionDelta {
  const segments = splitSegments(turns, compactions)
  const callsByMessage = new Map<string, ToolCall[]>()
  for (const call of toolCalls) {
    const list = callsByMessage.get(call.messageID) ?? []
    list.push(call)
    callsByMessage.set(call.messageID, list)
  }

  const deltas: ToolDelta[] = []
  for (const segment of segments) {
    const order = new Map<string, number>()
    segment.turns.forEach((t, i) => order.set(t.messageID, i))
    // The segment carries the tool calls its own turns issued, so the
    // waterfall can list them under the step that made them. A call whose
    // message is not one of this segment's turns predates the visible
    // history: it is skipped here, exactly as it is skipped in the delta
    // math below.
    segment.toolCalls = []
    for (const turn of segment.turns) {
      const calls = callsByMessage.get(turn.messageID)
      if (calls) segment.toolCalls.push(...calls)
    }
    for (const [messageID, calls] of callsByMessage) {
      const index = order.get(messageID)
      if (index === undefined) continue // call predates visible history; skip
      const linger = Math.max(0, segment.turns.length - 1 - index)
      for (const call of calls) {
        if (call.status === "called") continue // never finished: no output
        const outputTokens = estimate(call.outputText ?? "")
        if (!outputTokens) continue
        // Every later step in this segment re-reads the output as prompt
        // input; each read is billed (uncached or cache-hit, either way paid).
        const cumulativeTokens = outputTokens * linger
        const delta: ToolDelta = {
          toolID: call.toolID,
          name: call.name,
          inputSummary: call.inputSummary,
          messageID,
          status: call.status,
          outputTokens,
          lingerTurns: linger,
          cumulativeTokens,
        }
        if (inputPricePerToken !== undefined) {
          delta.cumulativeCostUsd = cumulativeTokens * inputPricePerToken
        }
        deltas.push(delta)
      }
    }
  }

  const polluters = [...deltas].sort((a, b) => b.cumulativeTokens - a.cumulativeTokens)
  return { segments, deltas, polluters }
}

function estimate(text: string): number {
  return Math.ceil(text.length / 4)
}

function bySeq(a: Turn, b: Turn): number {
  return a.seq - b.seq
}
