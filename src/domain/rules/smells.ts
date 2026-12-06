// The three deterministic Token Smell rules. Each takes plain trace data and
// returns explainable findings; no repository or runtime access lives here.

import { estimateTokens } from "./estimate.ts"
import { computeDelta } from "./delta.ts"
import { computeBlame } from "./blame.ts"
import { nearestMutationBefore } from "../entities/mutation.ts"
import type { PromptMutation } from "../entities/mutation.ts"
import type { Compaction, ToolCall, Turn } from "../entities/trace.ts"
import type { TokenSmell } from "../entities/smell.ts"
import {
  CACHE_CLIFF_DROP,
  CACHE_CLIFF_MIN_PROMPT,
  CONTEXT_BOMB_SEVERE,
  CONTEXT_BOMB_THRESHOLD,
  SHELL_TOOLS,
  THRASH_MIN_CONSECUTIVE,
} from "../entities/smell.ts"

export function fmtTokens(n: number): string {
  return Math.round(n).toLocaleString("en-US")
}

/** Rule 1 — Context Bomb: one tool output adds more than 8k tokens. */
export function findContextBombs(toolCalls: ToolCall[]): TokenSmell[] {
  const bombs: TokenSmell[] = []
  for (const call of toolCalls) {
    if (call.status === "called") continue
    const outputTokens = estimateTokens(call.outputText ?? "")
    if (outputTokens <= CONTEXT_BOMB_THRESHOLD) continue
    bombs.push({
      kind: "context_bomb",
      severity: outputTokens > CONTEXT_BOMB_SEVERE ? "high" : "medium",
      title: `${call.name} output is ${fmtTokens(outputTokens)} tokens`,
      detail:
        `Step ${call.messageID} received an estimated ${fmtTokens(outputTokens)}-token output from ${call.name}` +
        (call.inputSummary ? ` (${call.inputSummary})` : "") +
        `. Every later step keeps re-billing it as prompt input.`,
      evidence: {
        messageID: call.messageID,
        toolID: call.toolID,
        name: call.name,
        outputTokens,
        inputSummary: call.inputSummary,
      },
    })
  }
  return bombs.sort((a, b) => {
    const av = a.kind === "context_bomb" ? a.evidence.outputTokens : 0
    const bv = b.kind === "context_bomb" ? b.evidence.outputTokens : 0
    return bv - av
  })
}

/** Rule 2 — Thrash Loop: 3+ consecutive shell calls fail or repeat the same command. */
export function findThrashLoops(toolCalls: ToolCall[]): TokenSmell[] {
  const loops: TokenSmell[] = []
  const window: ToolCall[] = []
  const counts = new Map<string, number>()
  // only the maximal window of one run is reported: a longer window replaces
  // the earlier report instead of duplicating it
  let reportedSize = 0

  const isFailure = (call: ToolCall): boolean => {
    if (call.status === "failed") return true
    // runtimes often report the call as completed but embed the exit code
    return /exit (code: )?[1-9]|Exit code: [1-9]/i.test(call.outputText ?? "")
  }

  const flush = () => {
    if (window.length < THRASH_MIN_CONSECUTIVE) return
    if (window.length <= reportedSize) return
    const allFailed = window.every(isFailure)
    const worst = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
    const repeated = worst !== undefined && worst[1] >= THRASH_MIN_CONSECUTIVE
    if (!allFailed && !repeated) return
    const trigger = repeated ? (worst?.[0] ?? "a shell command") : (window.find(isFailure)?.inputSummary ?? "a shell command")
    const loop: TokenSmell = {
      kind: "thrash_loop",
      severity: "high",
      title: `Thrash loop: ${window.length} consecutive ${window[0]?.name ?? "shell"} calls`,
      detail:
        `${window.length} consecutive shell calls ` +
        (allFailed ? "all failed" : `with "${trigger}" repeated ${worst?.[1] ?? 0} times`) +
        `. Each retry re-bills the whole loop history as prompt input.`,
      evidence: {
        messageIDs: [...new Set(window.map((c) => c.messageID))],
        calls: window.map((c) => ({ name: c.name, inputSummary: c.inputSummary, error: c.error })),
      },
    }
    // same run as the previous report: keep one smell, at the larger window
    if (reportedSize > 0 && loops.length) loops[loops.length - 1] = loop
    else loops.push(loop)
    reportedSize = window.length
  }

  for (const call of toolCalls) {
    const isShell = (SHELL_TOOLS as readonly string[]).includes(call.name.toLowerCase())
    if (isShell) {
      window.push(call)
      const key = normalizeCommand(call.inputSummary)
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
      flush()
    } else if (call.status !== "called") {
      // any other completed tool call breaks the consecutive run
      window.length = 0
      counts.clear()
      reportedSize = 0
    }
  }
  return loops
}

function normalizeCommand(summary?: string): string | undefined {
  if (!summary) return undefined
  return summary.replace(/\s+/g, " ").trim().slice(0, 60)
}

/** Rule 3 — Cache Cliff: cached-input ratio drops by more than 50% mid-session. */
export function findCacheCliffs(turns: Turn[]): TokenSmell | undefined {
  let prev: { ratio: number; messageID: string; promptTokens: number } | undefined
  for (const turn of turns) {
    const cached = turn.tokens.cacheRead
    const uncached = turn.tokens.input
    const promptTokens = cached + uncached
    if (promptTokens < CACHE_CLIFF_MIN_PROMPT) continue
    const ratio = cached / promptTokens
    if (prev && prev.ratio - ratio > CACHE_CLIFF_DROP) {
      return {
        kind: "cache_cliff",
        severity: "medium",
        title: `Cache cliff: cached input fell ${(prev.ratio * 100).toFixed(0)}% -> ${(ratio * 100).toFixed(0)}%`,
        detail:
          `Step ${turn.messageID} billed ${fmtTokens(uncached)} uncached prompt tokens after a ${(
            prev.ratio * 100
          ).toFixed(0)}% cached stretch. Something reshaped the prompt: a schema/tool change, an instruction edit, or a mid-session context mutation.`,
        evidence: { messageID: turn.messageID, beforeRatio: prev.ratio, afterRatio: ratio, promptTokens },
      }
    }
    prev = { ratio, messageID: turn.messageID, promptTokens }
  }
  return undefined
}

/** Full session analysis: delta math + the three smells + roll-up totals. */
export function analyze(
  sessionRef: import("../entities/smell.ts").SessionRef,
  turns: Turn[],
  toolCalls: ToolCall[],
  compactions: Compaction[],
  opts: {
    auxCost?: number
    revertedCost?: number
    inputPricePerToken?: number
    mutations?: PromptMutation[]
  } = {},
): import("../entities/smell.ts").SessionAnalysis {
  const delta = computeDelta(turns, toolCalls, compactions, opts.inputPricePerToken)
  const blame = computeBlame(turns, toolCalls, compactions)
  const cliff = findCacheCliffs(turns)
  if (cliff && cliff.kind === "cache_cliff") {
    const turn = turns.find((t) => t.messageID === cliff.evidence.messageID)
    const at = turn?.timeStarted ?? turn?.timeEnded
    const mutation = at ? nearestMutationBefore(at, opts.mutations ?? []) : undefined
    if (mutation) {
      const seconds = Math.max(0, Math.round(((at ?? 0) - mutation.time) / 1000))
      cliff.detail += ` Nearest prompt mutation ${seconds}s earlier: ${mutation.detail ?? mutation.kind}.`
      ;(cliff.evidence as { mutation?: string }).mutation = mutation.id
    }
  }
  const smells = [...findThrashLoops(toolCalls), ...findContextBombs(toolCalls), ...(cliff ? [cliff] : [])]
  const severityOrder = { high: 0, medium: 1 }
  smells.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity])

  return {
    session: sessionRef,
    smells,
    delta,
    blame,
    totals: {
      steps: turns.length,
      cost: turns.reduce((s, t) => s + t.cost, 0),
      input: turns.reduce((s, t) => s + t.tokens.input, 0),
      cached: turns.reduce((s, t) => s + t.tokens.cacheRead, 0),
      output: turns.reduce((s, t) => s + t.tokens.output, 0),
      reasoning: turns.reduce((s, t) => s + t.tokens.reasoning, 0),
      auxCost: opts.auxCost ?? 0,
      compactionCost: compactions.reduce((s, c) => s + (c.cost ?? 0), 0),
      revertedCost: opts.revertedCost ?? 0,
    },
  }
}
