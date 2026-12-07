// Token Smell domain types: deterministic, explainable waste detectors.
// No ML in the MVP — each rule is reproducible from the trace alone.

import type { SessionDelta } from "./delta.ts"
import type { Session } from "./trace.ts"
import type { ContextBlame } from "../rules/blame.ts"

export const CONTEXT_BOMB_THRESHOLD = 8_000
export const CONTEXT_BOMB_SEVERE = 30_000
export const CACHE_CLIFF_DROP = 0.5
export const CACHE_CLIFF_MIN_PROMPT = 2_000
export const THRASH_MIN_CONSECUTIVE = 3
export const SHELL_TOOLS = ["bash", "shell", "terminal"] as const

export type TokenSmell =
  | {
      kind: "context_bomb"
      severity: "high" | "medium"
      title: string
      detail: string
      evidence: { messageID: string; toolID: string; name: string; outputTokens: number; inputSummary?: string }
    }
  | {
      kind: "thrash_loop"
      severity: "high"
      title: string
      detail: string
      evidence: {
        messageIDs: string[]
        calls: { name: string; inputSummary?: string; error?: string }[]
      }
    }
  | {
      kind: "cache_cliff"
      severity: "medium"
      title: string
      detail: string
      evidence: { messageID: string; beforeRatio: number; afterRatio: number; promptTokens: number }
    }

export type SessionRef = Pick<
  Session,
  "sessionID" | "title" | "parentID" | "directory" | "agent" | "providerID" | "modelID" | "timeCreated"
>

export type Totals = {
  steps: number
  cost: number
  input: number
  cached: number
  output: number
  reasoning: number
  auxCost: number
  compactionCost: number
  revertedCost: number
}

export type SessionAnalysis = {
  session: SessionRef
  smells: TokenSmell[]
  delta: SessionDelta
  blame: ContextBlame
  totals: Totals
}
