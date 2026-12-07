// Trace entities. Runtime-agnostic: every agent runtime (OpenCode V2 today,
// others later) maps its own telemetry onto these shapes via an ingestion
// adapter, and everything inside the domain speaks only these.

import type { PromptMutation } from "./mutation.ts"

export type TokenUsage = {
  /** Uncached prompt tokens, billed at full input price. */
  input: number
  output: number
  reasoning: number
  /** Prompt tokens served from the provider cache. */
  cacheRead: number
  cacheWrite: number
}

export const emptyTokens = (): TokenUsage => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })

/** One assistant model call inside a session ("turn" / "step"). */
export type Turn = {
  sessionID: string
  messageID: string
  agent?: string
  providerID?: string
  modelID?: string
  finish?: string
  cost: number
  tokens: TokenUsage
  /**
   * The stored `tokens_json` of this turn, verbatim.
   *
   * Cache-write tokens have no column: they live only inside this JSON. The
   * parsed `tokens.cacheWrite` reads a missing value as zero, so the raw
   * JSON is kept to tell "no cache-write tokens" apart from "the field was
   * never recorded".
   */
  tokensJSON?: string
  timeStarted?: number
  timeEnded?: number
  firstTokenLatencyMs?: number
  files?: string[]
  error?: string
  seq: number
}

/** One tool call issued by a turn. */
export type ToolCall = {
  sessionID: string
  messageID: string
  toolID: string
  name: string
  inputSummary?: string
  status: "called" | "success" | "failed"
  outputText?: string
  error?: string
  timeCalled?: number
  timeEnded?: number
}

/** A context compaction that rewrites history. */
export type Compaction = {
  sessionID: string
  eventID: string
  reason?: string
  timeStarted?: number
  timeEnded?: number
  cost?: number
  tokens?: TokenUsage
  seq: number
}

/** Model spend that is not a turn: titles, one-shot generation. */
export type AuxUsage = {
  sessionID: string
  eventID: string
  source?: string
  cost: number
  tokens: TokenUsage
}

/**
 * One execution of a session.
 *
 * `idle` is a terminal status: a session whose only run-end signal is
 * `session.idle` did finish, and its snapshot counts as complete.
 *
 * `runOrder` is the session's monotonic run sequence, allocated through the
 * event sequence. It is what tells two runs apart when their timestamps share
 * a millisecond, and it is what decides which run is the latest one.
 *
 * `nudgesEnabled` records whether live nudges were on for this run. An empty
 * `nudges` table can mean nudges were disabled, not that there were zero
 * nudges, so the setting has to be stored per run.
 */
export type Run = {
  sessionID: string
  status: "started" | "succeeded" | "failed" | "interrupted" | "idle"
  time: number
  error?: string
  runOrder?: number
  nudgesEnabled?: boolean
}

export type Revert = {
  sessionID: string
  kind: "staged" | "committed"
  time: number
  toMessageID?: string
  payload?: string
}

export type UserPrompt = {
  sessionID: string
  inboxID: string
  time: number
}

export type Session = {
  sessionID: string
  parentID?: string
  projectID?: string
  directory?: string
  title?: string
  agent?: string
  providerID?: string
  modelID?: string
  source: string
  timeCreated: number
  timeUpdated: number
  outcome?: string
}

export type SessionSummary = Session & {
  steps: number
  cost: number
  auxCost: number
  compactionCost: number
  input: number
  cached: number
  output: number
  children: number
  lastActivity: number
  avgFirstTokenMs?: number
  /** Agent and model of the newest turn: who ran this session last. */
  lastAgent?: string
  lastModel?: string
}

export type VcsSnapshot = {
  sessionID: string
  time: number
  fileCount: number
  files: string[]
}

export type SessionTrace = {
  session: Session
  turns: Turn[]
  toolCalls: ToolCall[]
  compactions: Compaction[]
  auxUsage: AuxUsage[]
  reverts: Revert[]
  prompts: UserPrompt[]
  children: Session[]
  mutations: PromptMutation[]
}
