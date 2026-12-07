// Token Smell domain types: deterministic, explainable waste detectors.
// No ML in the MVP — each rule is reproducible from the trace alone.

import type { SessionDelta } from "./delta.ts"
import type { Session } from "./trace.ts"
import type { ContextBlame } from "../rules/blame.ts"

export const CONTEXT_BOMB_THRESHOLD = 8_000
/**
 * Severe context bombs are the ones that flood the prompt for the rest of the
 * run: above this many estimated tokens the severity is "high".
 *
 * 15,000, not 30,000: stored tool output is truncated to 80,000 characters
 * (`MAX_OUTPUT_CHARS` in `src/infrastructure/db/sqlite-trace-repository.ts`) and
 * `estimateTokens()` counts 4 characters per token, so no detected output can
 * exceed 20,000 estimated tokens. A 30,000-token bar could never be crossed,
 * which made the "high" severity unreachable. At 15,000 the bar is reachable
 * and most bombs still stay "medium".
 */
export const CONTEXT_BOMB_SEVERE = 15_000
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
