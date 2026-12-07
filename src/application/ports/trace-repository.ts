// Port: persistence of traces. Implemented in infrastructure/db; consumed by
// use cases (reads) and ingestion adapters (writes).

import type { Session, SessionSummary, SessionTrace, Turn, ToolCall, Compaction, AuxUsage, Run, Revert, UserPrompt } from "../../domain/entities/trace.ts"
import type { PromptMutation } from "../../domain/entities/mutation.ts"
import type { VcsSnapshot } from "../../domain/entities/trace.ts"

export interface TraceRepository {
  // reads
  listSessions(): Promise<SessionSummary[]>
  getTrace(sessionID: string): Promise<SessionTrace | undefined>
  getSession(sessionID: string): Promise<Session | undefined>
  getTurn(sessionID: string, messageID: string): Promise<Turn | undefined>
  /** Turns stored with zero cost despite tokens, oldest first: candidates for cost estimation. */
  turnsMissingCost(limit: number): Promise<Turn[]>

  // writes (ingestion adapters)
  upsertSession(row: Session): Promise<void>
  /** Fill a session's project directory when `session.created` was missed (e.g. a plugin reload). */
  setSessionDirectory(sessionID: string, directory: string): Promise<void>
  upsertTurn(row: Turn): Promise<void>
  /** Store an estimated cost for a turn recorded without one. */
  updateTurnCost(sessionID: string, messageID: string, cost: number): Promise<void>
  recordFirstToken(sessionID: string, messageID: string, at: number): Promise<void>
  upsertToolCall(row: ToolCall): Promise<void>
  upsertCompaction(row: Compaction): Promise<void>
  upsertAuxUsage(row: AuxUsage): Promise<void>
  recordRun(row: Run): Promise<void>
  recordRevert(row: Revert): Promise<void>
  recordPrompt(row: UserPrompt): Promise<void>
  upsertMutation(row: PromptMutation): Promise<void>
  recordNudge(row: { sessionID: string; kind: string; text: string; time: number }): Promise<void>
  markNudgesRemoved(sessionID: string, at: number): Promise<void>
  listNudges(sessionID: string): Promise<{ time: number; kind: string; text: string; removedAt?: number }[]>
  recordVcsSnapshot(row: VcsSnapshot): Promise<void>
  latestVcsSnapshot(sessionID: string): Promise<VcsSnapshot | undefined>

  close(): Promise<void>
}
