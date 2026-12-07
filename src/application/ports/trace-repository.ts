// Port: persistence of traces. Implemented in infrastructure/db; consumed by
// use cases (reads) and ingestion adapters (writes).

import type { Session, SessionSummary, SessionTrace, Turn, ToolCall, Compaction, AuxUsage, Run, Revert, UserPrompt } from "../../domain/entities/trace.ts"
import type { PromptMutation } from "../../domain/entities/mutation.ts"
import type { VcsSnapshot } from "../../domain/entities/trace.ts"
import type { MetricSnapshot, RuleMarker, SpendPairRow, TrapSignatureRow } from "../../domain/entities/metrics.ts"

export interface TraceRepository {
  // reads
  listSessions(): Promise<SessionSummary[]>
  getTrace(sessionID: string): Promise<SessionTrace | undefined>
  getSession(sessionID: string): Promise<Session | undefined>
  getTurn(sessionID: string, messageID: string): Promise<Turn | undefined>
  /** Turns stored with zero cost despite tokens, oldest first: candidates for cost estimation. */
  turnsMissingCost(limit: number): Promise<Turn[]>
  /**
   * One page of turns stored with zero cost despite tokens, keyed by
   * (time_ended, session_id, message_id).
   *
   * The cursor advances past a turn that cannot be priced, so the repair
   * pass reaches the turns behind it.
   */
  turnsMissingCostPage(
    cursor: { timeEnded: number; sessionID: string; messageID: string },
    limit: number,
  ): Promise<Turn[]>
  /**
   * Every distinct non-null `sessions.directory`, uncapped.
   *
   * `listSessions()` caps at 500 rows, so a directory list built from it can
   * miss a project. Marker validation needs the real set.
   */
  listKnownDirectories(): Promise<string[]>
  /** Every stored session id, paged by keyset over (time_created, session_id). */
  listSessionPage(cursor: { timeCreated: number; sessionID: string }, limit: number): Promise<Session[]>
  /** The runs of one session, ordered by run order (then time for legacy rows). */
  listRuns(sessionID: string): Promise<Run[]>
  /** The stored snapshot of one session. */
  getMetricSnapshot(sessionID: string): Promise<MetricSnapshot | undefined>
  /** The stored snapshots of the sessions in a directory, ordered by first observation. */
  listMetricSnapshots(directory: string): Promise<MetricSnapshot[]>
  /** The trap-signature rows of one session. */
  listTrapSignatures(sessionID: string): Promise<TrapSignatureRow[]>
  /** The per-turn spend pairs of one session. */
  listSpendPairs(sessionID: string): Promise<SpendPairRow[]>
  /**
   * The per-turn spend pairs of many sessions at once.
   *
   * The overview page needs the per-turn series of every session it
   * analyzed, and asking for one session at a time is a query per session.
   * An empty list returns nothing: the `IN ()` clause would be a syntax
   * error.
   */
  listSpendPairsForSessions(sessionIDs: string[]): Promise<SpendPairRow[]>
  /** The rule markers of one directory, oldest first. */
  listRuleMarkers(directory: string): Promise<RuleMarker[]>
  /** One rule marker by its id. */
  getRuleMarker(markerID: string): Promise<RuleMarker | undefined>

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

  // writes (metrics)
  /**
   * Store one session's snapshot together with its trap-signature and
   * spend-pair rows, in a single transaction. The snapshot's primary key
   * makes a repeated write idempotent.
   */
  saveMetricSnapshot(
    snapshot: MetricSnapshot,
    trapSignatures: TrapSignatureRow[],
    spendPairs: SpendPairRow[],
  ): Promise<void>
  /** Store a rule marker. */
  saveRuleMarker(marker: RuleMarker): Promise<void>

  close(): Promise<void>
}
