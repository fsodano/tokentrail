// Context Blame: attribute a session's recent billed input to its origin.
// For the last W steps of the current (post-compaction) segment, a tool
// output first returned at step k is carried into every later step's prompt,
// so its estimated size is billed again on each of those steps. The share of
// a window's billed input traceable to one output is the "blame".

import type { Compaction, ToolCall, Turn } from "../entities/trace.ts"
import { splitSegments } from "./delta.ts"

export const BLAME_WINDOW_DEFAULT = 9

export type BlameItem = {
  toolID: string
  name: string
  inputSummary?: string
  messageID: string
  /** step index (1-based) inside the window where the output first appeared */
  firstSeenStep: number
  /** estimated tokens this output contributes across the window */
  contributionTokens: number
  /** contributionTokens / totalBilled (0..1+, estimate-based) */
  share: number
}

export type StepBlame = {
  messageID: string
  billed: number
  /** estimated tokens of prior tool outputs still carried into this step */
  attributedEst: number
  attributedShare: number
}

export type ContextBlame = {
  windowSteps: number
  totalBilled: number
  attributedTotal: number
  attributedShare: number
  items: BlameItem[]
  perStep: StepBlame[]
  headline?: string
}

export function computeBlame(
  turns: Turn[],
  toolCalls: ToolCall[],
  compactions: Compaction[],
  opts: { window?: number } = {},
): ContextBlame {
  const windowSize = opts.window ?? BLAME_WINDOW_DEFAULT
  const segments = splitSegments(turns, compactions)
  const segment = segments[segments.length - 1]
  const empty: ContextBlame = {
    windowSteps: 0,
    totalBilled: 0,
    attributedTotal: 0,
    attributedShare: 0,
    items: [],
    perStep: [],
  }
  if (!segment) return empty

  const window = segment.turns.slice(-windowSize)
  if (!window.length) return empty
  const windowStart = segment.turns.length - window.length
  const windowIndex = new Map<string, number>()
  window.forEach((t, i) => windowIndex.set(t.messageID, i))
  const segmentIndex = new Map<string, number>()
  segment.turns.forEach((t, i) => segmentIndex.set(t.messageID, i))

  // estimated output size per call, keyed by the step that produced it
  const outputsByStep = new Map<string, { toolID: string; name: string; inputSummary?: string; est: number }[]>()
  for (const call of toolCalls) {
    if (call.status === "called") continue
    if (!segmentIndex.has(call.messageID)) continue // outside the current context segment
    const est = Math.ceil((call.outputText?.length ?? 0) / 4)
    if (!est) continue
    const list = outputsByStep.get(call.messageID) ?? []
    list.push({ toolID: call.toolID, name: call.name, inputSummary: call.inputSummary, est })
    outputsByStep.set(call.messageID, list)
  }

  let totalBilled = 0
  const perStep: StepBlame[] = []
  for (let w = 0; w < window.length; w++) {
    const turn = window[w]
    if (!turn) continue
    const billed = turn.tokens.input + turn.tokens.cacheRead
    totalBilled += billed
    let attributed = 0
    const stepPos = windowStart + w
    for (let s = 0; s < stepPos; s++) {
      const stepTurn = segment.turns[s]
      if (!stepTurn) continue
      for (const out of outputsByStep.get(stepTurn.messageID) ?? []) attributed += out.est
    }
    perStep.push({
      messageID: turn.messageID,
      billed,
      attributedEst: attributed,
      attributedShare: billed > 0 ? Math.min(attributed / billed, 1) : 0,
    })
  }

  const contributions = new Map<string, BlameItem>()
  for (let s = 0; s < segment.turns.length; s++) {
    const stepTurn = segment.turns[s]
    if (!stepTurn) continue
    for (const out of outputsByStep.get(stepTurn.messageID) ?? []) {
      // steps in the window that still carry this output: window steps after s
      const carried = window.filter((_, w) => windowStart + w > s).length
      if (!carried) continue
      const key = out.toolID
      const existing = contributions.get(key)
      if (existing) {
        existing.contributionTokens += out.est * carried
      } else {
        contributions.set(key, {
          toolID: out.toolID,
          name: out.name,
          inputSummary: out.inputSummary,
          messageID: stepTurn.messageID,
          firstSeenStep: s + 1,
          contributionTokens: out.est * carried,
          share: 0,
        })
      }
    }
  }

  const items = [...contributions.values()].sort((a, b) => b.contributionTokens - a.contributionTokens)
  const attributedTotal = items.reduce((sum, i) => sum + i.contributionTokens, 0)
  for (const item of items) item.share = totalBilled > 0 ? item.contributionTokens / totalBilled : 0

  const top = items[0]
  let headline: string | undefined
  if (top && top.share >= 0.2 && totalBilled > 0) {
    headline =
      `${Math.round(top.share * 100)}% of the last ${window.length} steps' input tokens trace back to ` +
      `${top.name}${top.inputSummary ? ` (${top.inputSummary})` : ""}, first returned in Step ${top.firstSeenStep}.`
  }

  return {
    windowSteps: window.length,
    totalBilled,
    attributedTotal,
    attributedShare: totalBilled > 0 ? Math.min(attributedTotal / totalBilled, 1) : 0,
    items: items.slice(0, 12),
    perStep,
    headline,
  }
}
