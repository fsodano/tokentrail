// "Tool Context Delta" domain types: a tool output is not billed once. It
// stays in session history and is re-billed as prompt input on every later
// model call until history is rewritten (compaction).

import type { ToolCall, Turn } from "../entities/trace.ts"

export type DeltaSegment = {
  turns: Turn[]
  toolCalls: ToolCall[]
}

export type ToolDelta = {
  toolID: string
  name: string
  inputSummary?: string
  messageID: string
  status: ToolCall["status"]
  /** Estimated tokens the output added to context when it returned. */
  outputTokens: number
  /** Number of later steps in the same segment that re-read this output. */
  lingerTurns: number
  /** outputTokens x lingerTurns — every later step re-bills this output. */
  cumulativeTokens: number
  /** cumulativeTokens x input price, when the caller knows the price. */
  cumulativeCostUsd?: number
}

export type SessionDelta = {
  segments: DeltaSegment[]
  deltas: ToolDelta[]
  /** Sorted worst-first; this is the "Top Context Polluters" list. */
  polluters: ToolDelta[]
}
