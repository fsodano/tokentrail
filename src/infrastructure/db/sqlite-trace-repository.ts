// SQLite trace repository. Opens a database with the runtime's built-in
// SQLite binding (Bun's bun:sqlite, or Node's node:sqlite), so tokentrail
// ships zero native npm dependencies. Path defaults to ~/.tokentrail/traces.db.

import type {
  Session,
  SessionSummary,
  SessionTrace,
  Turn,
  ToolCall,
  Compaction,
  AuxUsage,
  Run,
  Revert,
  UserPrompt,
  TokenUsage,
} from "../../domain/entities/trace.ts"
import type { PromptMutation } from "../../domain/entities/mutation.ts"
import type { VcsSnapshot } from "../../domain/entities/trace.ts"
import { emptyTokens } from "../../domain/entities/trace.ts"
import type { TraceRepository } from "../../application/ports/trace-repository.ts"

interface SqliteLike {
  exec(sql: string): void
  run(sql: string, params: unknown[]): void
  all<T = Record<string, unknown>>(sql: string, params: unknown[]): T[]
  get<T = Record<string, unknown>>(sql: string, params: unknown[]): T | undefined
  transaction<T>(fn: () => T): T
  close(): void
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  parent_id TEXT,
  project_id TEXT,
  directory TEXT,
  title TEXT,
  agent TEXT,
  provider_id TEXT,
  model_id TEXT,
  source TEXT NOT NULL,
  time_created INTEGER NOT NULL,
  time_updated INTEGER NOT NULL,
  outcome TEXT
);
CREATE TABLE IF NOT EXISTS event_seq (
  session_id TEXT NOT NULL,
  key TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (session_id, key)
);
CREATE TABLE IF NOT EXISTS turns (
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  agent TEXT,
  provider_id TEXT,
  model_id TEXT,
  finish TEXT,
  cost REAL NOT NULL DEFAULT 0,
  tokens_json TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  time_started INTEGER,
  time_ended INTEGER,
  first_token_latency_ms INTEGER,
  files TEXT,
  error TEXT,
  seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, message_id)
);
CREATE TABLE IF NOT EXISTS tool_calls (
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  tool_id TEXT NOT NULL,
  name TEXT,
  input_summary TEXT,
  status TEXT NOT NULL,
  output_text TEXT,
  error TEXT,
  time_called INTEGER,
  time_ended INTEGER,
  PRIMARY KEY (session_id, message_id, tool_id)
);
CREATE TABLE IF NOT EXISTS compactions (
  session_id TEXT NOT NULL,
  event_id TEXT PRIMARY KEY,
  reason TEXT,
  time_started INTEGER,
  time_ended INTEGER,
  cost REAL,
  tokens_json TEXT,
  seq INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS aux_usage (
  session_id TEXT NOT NULL,
  event_id TEXT PRIMARY KEY,
  source TEXT,
  cost REAL NOT NULL DEFAULT 0,
  tokens_json TEXT
);
CREATE TABLE IF NOT EXISTS runs (
  session_id TEXT NOT NULL,
  status TEXT NOT NULL,
  time INTEGER NOT NULL,
  error TEXT,
  PRIMARY KEY (session_id, status, time)
);
CREATE TABLE IF NOT EXISTS reverts (
  session_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  time INTEGER NOT NULL,
  to_message_id TEXT,
  payload TEXT,
  PRIMARY KEY (session_id, kind, time)
);
CREATE TABLE IF NOT EXISTS prompts (
  session_id TEXT NOT NULL,
  inbox_id TEXT NOT NULL,
  time INTEGER NOT NULL,
  PRIMARY KEY (session_id, inbox_id)
);
CREATE TABLE IF NOT EXISTS mutations (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  time INTEGER NOT NULL,
  detail TEXT
);
CREATE TABLE IF NOT EXISTS nudges (
  session_id TEXT NOT NULL,
  time INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  removed_at INTEGER,
  PRIMARY KEY (session_id, time)
);
CREATE TABLE IF NOT EXISTS vcs_snapshots (
  session_id TEXT NOT NULL,
  time INTEGER NOT NULL,
  file_count INTEGER NOT NULL,
  files_json TEXT,
  PRIMARY KEY (session_id, time)
);
CREATE INDEX IF NOT EXISTS idx_turns_session ON turns (session_id, seq);
CREATE INDEX IF NOT EXISTS idx_tools_session ON tool_calls (session_id, message_id);
`

const MAX_OUTPUT_CHARS = 80_000

export class SqliteTraceRepository implements TraceRepository {
  private readonly db: SqliteLike

  constructor(db: SqliteLike) {
    this.db = db
  }

  static async open(path: string): Promise<SqliteTraceRepository> {
    const db = await openSqlite(path)
    db.exec("PRAGMA journal_mode = WAL")
    db.exec("PRAGMA synchronous = NORMAL")
    db.exec("PRAGMA busy_timeout = 5000")
    db.exec(SCHEMA)
    return new SqliteTraceRepository(db)
  }

  // -- reads ----------------------------------------------------------------

  async listSessions(): Promise<SessionSummary[]> {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT s.*,
         (SELECT COUNT(*) FROM turns t WHERE t.session_id = s.session_id) AS steps,
         (SELECT COUNT(*) FROM sessions c WHERE c.parent_id = s.session_id) AS children,
         COALESCE((SELECT SUM(cost) FROM turns t WHERE t.session_id = s.session_id), 0) AS cost,
         COALESCE((SELECT SUM(cost) FROM aux_usage a WHERE a.session_id = s.session_id), 0) AS aux_cost,
         COALESCE((SELECT SUM(cost) FROM compactions c WHERE c.session_id = s.session_id), 0) AS compaction_cost,
         COALESCE((SELECT SUM(input_tokens) FROM turns t WHERE t.session_id = s.session_id), 0) AS input,
         COALESCE((SELECT SUM(cached_tokens) FROM turns t WHERE t.session_id = s.session_id), 0) AS cached,
         COALESCE((SELECT SUM(output_tokens) FROM turns t WHERE t.session_id = s.session_id), 0) AS output,
         COALESCE((SELECT MAX(time_ended) FROM turns t WHERE t.session_id = s.session_id), s.time_updated) AS last_activity,
         (SELECT AVG(first_token_latency_ms) FROM turns t WHERE t.session_id = s.session_id AND first_token_latency_ms IS NOT NULL) AS avg_ttft,
         (SELECT t.agent FROM turns t WHERE t.session_id = s.session_id ORDER BY t.time_started DESC, t.seq DESC LIMIT 1) AS last_agent,
         (SELECT t.model_id FROM turns t WHERE t.session_id = s.session_id ORDER BY t.time_started DESC, t.seq DESC LIMIT 1) AS last_model
       FROM sessions s
       ORDER BY s.time_updated DESC
       LIMIT 500`,
      [],
    )
    return rows.map(
      (r): SessionSummary => ({
        sessionID: String(r.session_id),
        parentID: str(r.parent_id),
        projectID: str(r.project_id),
        directory: str(r.directory),
        title: str(r.title),
        agent: str(r.agent),
        providerID: str(r.provider_id),
        modelID: str(r.model_id),
        source: String(r.source),
        timeCreated: num(r.time_created),
        timeUpdated: num(r.time_updated),
        outcome: str(r.outcome),
        steps: num(r.steps),
        cost: num(r.cost),
        auxCost: num(r.aux_cost),
        compactionCost: num(r.compaction_cost),
        input: num(r.input),
        cached: num(r.cached),
        output: num(r.output),
        children: num(r.children),
        lastActivity: num(r.last_activity),
        avgFirstTokenMs: r.avg_ttft == null ? undefined : num(r.avg_ttft),
        lastAgent: str(r.last_agent),
        lastModel: str(r.last_model),
      }),
    )
  }

  async getTrace(sessionID: string): Promise<SessionTrace | undefined> {
    const sess = this.db.get<Record<string, unknown>>(`SELECT * FROM sessions WHERE session_id = ?`, [sessionID])
    if (!sess) return undefined
    return {
      session: sessionFrom(sess),
      turns: this.db
        .all<Record<string, unknown>>(`SELECT * FROM turns WHERE session_id = ? ORDER BY seq`, [sessionID])
        .map(turnFrom),
      toolCalls: this.db
        .all<Record<string, unknown>>(`SELECT * FROM tool_calls WHERE session_id = ? ORDER BY rowid`, [sessionID])
        .map(toolFrom),
      compactions: this.db
        .all<Record<string, unknown>>(`SELECT * FROM compactions WHERE session_id = ? ORDER BY seq`, [sessionID])
        .map(compactionFrom),
      auxUsage: this.db
        .all<Record<string, unknown>>(`SELECT * FROM aux_usage WHERE session_id = ?`, [sessionID])
        .map(auxFrom),
      reverts: this.db
        .all<Record<string, unknown>>(`SELECT * FROM reverts WHERE session_id = ? ORDER BY time`, [sessionID])
        .map(
          (r): Revert => ({
            sessionID,
            kind: String(r.kind) as Revert["kind"],
            time: num(r.time),
            toMessageID: str(r.to_message_id),
            payload: str(r.payload),
          }),
        ),
      prompts: this.db
        .all<Record<string, unknown>>(`SELECT * FROM prompts WHERE session_id = ? ORDER BY time`, [sessionID])
        .map((r): UserPrompt => ({ sessionID, inboxID: String(r.inbox_id), time: num(r.time) })),
      children: this.db
        .all<Record<string, unknown>>(`SELECT * FROM sessions WHERE parent_id = ? ORDER BY time_created`, [sessionID])
        .map(sessionFrom),
      mutations: this.db
        .all<Record<string, unknown>>(
          `SELECT * FROM mutations WHERE session_id = ?
             OR (session_id = '' AND time >= ? AND time <= ?)
           ORDER BY time`,
          [sessionID, sessionFrom(sess).timeCreated - 60_000, sessionFrom(sess).timeUpdated + 60_000],
        )
        .map(
          (r): PromptMutation => ({
            id: String(r.id),
            sessionID: String(r.session_id),
            kind: String(r.kind) as PromptMutation["kind"],
            time: num(r.time),
            detail: str(r.detail),
          }),
        ),
    }
  }

  async getSession(sessionID: string): Promise<Session | undefined> {
    const r = this.db.get<Record<string, unknown>>(`SELECT * FROM sessions WHERE session_id = ?`, [sessionID])
    return r ? sessionFrom(r) : undefined
  }

  async getTurn(sessionID: string, messageID: string): Promise<Turn | undefined> {
    const r = this.db.get<Record<string, unknown>>(`SELECT * FROM turns WHERE session_id = ? AND message_id = ?`, [
      sessionID,
      messageID,
    ])
    return r ? turnFrom(r) : undefined
  }

  async turnsMissingCost(limit: number): Promise<Turn[]> {
    return this.db
      .all<Record<string, unknown>>(
        `SELECT * FROM turns
          WHERE cost = 0
            AND (input_tokens + cached_tokens + output_tokens + reasoning_tokens) > 0
            AND provider_id IS NOT NULL AND model_id IS NOT NULL
          ORDER BY time_ended
          LIMIT ?`,
        [limit],
      )
      .map(turnFrom)
  }

  async updateTurnCost(sessionID: string, messageID: string, cost: number): Promise<void> {
    this.db.run(`UPDATE turns SET cost = ? WHERE session_id = ? AND message_id = ? AND cost = 0`, [
      cost,
      sessionID,
      messageID,
    ])
  }

  // -- writes ----------------------------------------------------------------
  async upsertSession(row: Session): Promise<void> {
    this.db.run(
      `INSERT INTO sessions (session_id, parent_id, project_id, directory, title, agent, provider_id, model_id, source, time_created, time_updated, outcome)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(session_id) DO UPDATE SET
         parent_id = COALESCE(excluded.parent_id, parent_id),
         project_id = COALESCE(excluded.project_id, project_id),
         directory = COALESCE(excluded.directory, directory),
         title = COALESCE(excluded.title, title),
         agent = COALESCE(excluded.agent, agent),
         provider_id = COALESCE(excluded.provider_id, provider_id),
         model_id = COALESCE(excluded.model_id, model_id),
         time_updated = COALESCE(excluded.time_updated, time_updated),
         outcome = COALESCE(excluded.outcome, outcome)`,
      [
        row.sessionID,
        row.parentID ?? null,
        row.projectID ?? null,
        row.directory ?? null,
        row.title ?? null,
        row.agent ?? null,
        row.providerID ?? null,
        row.modelID ?? null,
        row.source,
        row.timeCreated,
        row.timeUpdated,
        row.outcome ?? null,
      ],
    )
  }

  async setSessionDirectory(sessionID: string, directory: string): Promise<void> {
    this.db.run(`UPDATE sessions SET directory = ? WHERE session_id = ? AND directory IS NULL`, [directory, sessionID])
  }

  async upsertTurn(row: Turn): Promise<void> {
    const seq = this.nextSeq(row.sessionID, row.messageID)
    this.db.run(
      `INSERT INTO turns (session_id, message_id, agent, provider_id, model_id, finish, cost, tokens_json,
                          input_tokens, cached_tokens, output_tokens, reasoning_tokens,
                          time_started, time_ended, first_token_latency_ms, files, error, seq)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(session_id, message_id) DO UPDATE SET
         agent = COALESCE(excluded.agent, agent),
         provider_id = COALESCE(excluded.provider_id, provider_id),
         model_id = COALESCE(excluded.model_id, model_id),
         finish = COALESCE(excluded.finish, finish),
         cost = COALESCE(excluded.cost, cost),
         tokens_json = COALESCE(excluded.tokens_json, tokens_json),
         input_tokens = COALESCE(excluded.input_tokens, input_tokens),
         cached_tokens = COALESCE(excluded.cached_tokens, cached_tokens),
         output_tokens = COALESCE(excluded.output_tokens, output_tokens),
         reasoning_tokens = COALESCE(excluded.reasoning_tokens, reasoning_tokens),
         time_started = COALESCE(excluded.time_started, time_started),
         time_ended = COALESCE(excluded.time_ended, time_ended),
         first_token_latency_ms = COALESCE(excluded.first_token_latency_ms, first_token_latency_ms),
         files = COALESCE(excluded.files, files),
         error = COALESCE(excluded.error, error)`,
      [
        row.sessionID,
        row.messageID,
        row.agent ?? null,
        row.providerID ?? null,
        row.modelID ?? null,
        row.finish ?? null,
        row.cost,
        JSON.stringify(row.tokens),
        row.tokens.input,
        row.tokens.cacheRead,
        row.tokens.output,
        row.tokens.reasoning,
        row.timeStarted ?? null,
        row.timeEnded ?? null,
        row.firstTokenLatencyMs ?? null,
        row.files ? JSON.stringify(row.files) : null,
        row.error ?? null,
        seq,
      ],
    )
  }

  async recordFirstToken(sessionID: string, messageID: string, at: number): Promise<void> {
    this.db.run(
      `UPDATE turns SET first_token_latency_ms = ? - time_started
       WHERE session_id = ? AND message_id = ? AND first_token_latency_ms IS NULL AND time_started IS NOT NULL`,
      [at, sessionID, messageID],
    )
  }

  async upsertToolCall(row: ToolCall): Promise<void> {
    this.db.run(
      `INSERT INTO tool_calls (session_id, message_id, tool_id, name, input_summary, status, output_text, error, time_called, time_ended)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(session_id, message_id, tool_id) DO UPDATE SET
         name = COALESCE(excluded.name, name),
         input_summary = COALESCE(excluded.input_summary, input_summary),
         status = excluded.status,
         output_text = COALESCE(excluded.output_text, output_text),
         error = COALESCE(excluded.error, error),
         time_called = COALESCE(excluded.time_called, time_called),
         time_ended = COALESCE(excluded.time_ended, time_ended)`,
      [
        row.sessionID,
        row.messageID,
        row.toolID,
        row.name ?? null,
        row.inputSummary ?? null,
        row.status,
        truncate(row.outputText),
        row.error ?? null,
        row.timeCalled ?? null,
        row.timeEnded ?? null,
      ],
    )
  }

  async upsertCompaction(row: Compaction): Promise<void> {
    const seq = this.nextSeq(row.sessionID, `compaction:${row.eventID}`)
    this.db.run(
      `INSERT INTO compactions (session_id, event_id, reason, time_started, time_ended, cost, tokens_json, seq)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(event_id) DO UPDATE SET
         reason = COALESCE(excluded.reason, reason),
         time_started = COALESCE(excluded.time_started, time_started),
         time_ended = COALESCE(excluded.time_ended, time_ended),
         cost = COALESCE(excluded.cost, cost),
         tokens_json = COALESCE(excluded.tokens_json, tokens_json)`,
      [
        row.sessionID,
        row.eventID,
        row.reason ?? null,
        row.timeStarted ?? null,
        row.timeEnded ?? null,
        row.cost ?? null,
        row.tokens ? JSON.stringify(row.tokens) : null,
        seq,
      ],
    )
  }

  async upsertAuxUsage(row: AuxUsage): Promise<void> {
    this.db.run(
      `INSERT INTO aux_usage (session_id, event_id, source, cost, tokens_json) VALUES (?,?,?,?,?)
       ON CONFLICT(event_id) DO UPDATE SET
         source = COALESCE(excluded.source, source),
         cost = COALESCE(excluded.cost, cost)`,
      [row.sessionID, row.eventID, row.source, row.cost, JSON.stringify(row.tokens)],
    )
  }

  async recordRun(row: Run): Promise<void> {
    this.db.run(`INSERT OR IGNORE INTO runs (session_id, status, time, error) VALUES (?,?,?,?)`, [
      row.sessionID,
      row.status,
      row.time,
      row.error ?? null,
    ])
  }

  async recordRevert(row: Revert): Promise<void> {
    this.db.run(`INSERT OR IGNORE INTO reverts (session_id, kind, time, to_message_id, payload) VALUES (?,?,?,?,?)`, [
      row.sessionID,
      row.kind,
      row.time,
      row.toMessageID ?? null,
      row.payload ?? null,
    ])
  }

  async recordPrompt(row: UserPrompt): Promise<void> {
    this.db.run(`INSERT OR IGNORE INTO prompts (session_id, inbox_id, time) VALUES (?,?,?)`, [
      row.sessionID,
      row.inboxID,
      row.time,
    ])
  }

  async upsertMutation(row: PromptMutation): Promise<void> {
    this.db.run(
      `INSERT INTO mutations (id, session_id, kind, time, detail) VALUES (?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         kind = COALESCE(excluded.kind, kind),
         time = COALESCE(excluded.time, time),
         detail = COALESCE(excluded.detail, detail)`,
      [row.id, row.sessionID, row.kind, row.time, row.detail ?? null],
    )
  }

  async recordNudge(row: { sessionID: string; kind: string; text: string; time: number }): Promise<void> {
    this.db.run(`INSERT OR IGNORE INTO nudges (session_id, time, kind, text) VALUES (?,?,?,?)`, [
      row.sessionID,
      row.time,
      row.kind,
      row.text,
    ])
  }

  async markNudgesRemoved(sessionID: string, at: number): Promise<void> {
    this.db.run(`UPDATE nudges SET removed_at = ? WHERE session_id = ? AND removed_at IS NULL`, [at, sessionID])
  }

  async listNudges(sessionID: string): Promise<{ time: number; kind: string; text: string; removedAt?: number }[]> {
    return this.db
      .all<Record<string, unknown>>(`SELECT * FROM nudges WHERE session_id = ? ORDER BY time`, [sessionID])
      .map((r) => ({
        time: num(r.time),
        kind: String(r.kind),
        text: String(r.text),
        removedAt: opt(r.removed_at),
      }))
  }

  async recordVcsSnapshot(row: VcsSnapshot): Promise<void> {
    this.db.run(`INSERT OR REPLACE INTO vcs_snapshots (session_id, time, file_count, files_json) VALUES (?,?,?,?)`, [
      row.sessionID,
      row.time,
      row.fileCount,
      JSON.stringify(row.files.slice(0, 100)),
    ])
  }

  async latestVcsSnapshot(sessionID: string): Promise<VcsSnapshot | undefined> {
    const r = this.db.get<Record<string, unknown>>(
      `SELECT * FROM vcs_snapshots WHERE session_id = ? ORDER BY time DESC LIMIT 1`,
      [sessionID],
    )
    if (!r) return undefined
    return {
      sessionID,
      time: num(r.time),
      fileCount: num(r.file_count),
      files: safeArray(r.files_json) ?? [],
    }
  }

  async close(): Promise<void> {
    this.db.close()
  }

  private nextSeq(sessionID: string, key: string): number {
    return this.db.transaction(() => {
      const existing = this.db.get<{ n: number }>(`SELECT n FROM event_seq WHERE session_id = ? AND key = ?`, [
        sessionID,
        key,
      ])
      if (existing) return existing.n
      const max = this.db.get<{ m: number | null }>(`SELECT MAX(n) AS m FROM event_seq WHERE session_id = ?`, [
        sessionID,
      ])
      const n = (max?.m ?? 0) + 1
      this.db.run(`INSERT INTO event_seq (session_id, key, n) VALUES (?,?,?)`, [sessionID, key, n])
      return n
    })
  }
}

// -- runtime sqlite -----------------------------------------------------------

async function openSqlite(path: string): Promise<SqliteLike> {
  if (typeof Bun !== "undefined") {
    const { Database } = await import("bun:sqlite")
    const db = new Database(path, { create: true })
    return {
      exec: (sql: string) => db.exec(sql),
      run: (sql: string, params: unknown[]) => db.query(sql).run(...(params as never[])),
      all: <T>(sql: string, params: unknown[]) => db.query(sql).all(...(params as never[])) as T[],
      get: <T>(sql: string, params: unknown[]) => db.query(sql).get(...(params as never[])) as T | undefined,
      transaction: <T>(fn: () => T): T => db.transaction(fn)() as T,
      close: () => db.close(),
    }
  }
  const { DatabaseSync } = await import("node:sqlite")
  const db = new DatabaseSync(path)
  return {
    exec: (sql: string) => db.exec(sql),
    run: (sql: string, params: unknown[]) => {
      db.prepare(sql).run(...(params as never[]))
    },
    all: <T>(sql: string, params: unknown[]) => db.prepare(sql).all(...(params as never[])) as T[],
    get: <T>(sql: string, params: unknown[]) => db.prepare(sql).get(...(params as never[])) as T | undefined,
    transaction: <T>(fn: () => T): T => {
      db.exec("BEGIN IMMEDIATE")
      try {
        const out = fn()
        db.exec("COMMIT")
        return out
      } catch (err) {
        db.exec("ROLLBACK")
        throw err
      }
    },
    close: () => db.close(),
  }
}

// -- row mappers ----------------------------------------------------------------

function truncate(text?: string): string | undefined {
  if (!text) return undefined
  return text.length > MAX_OUTPUT_CHARS ? text.slice(0, MAX_OUTPUT_CHARS) : text
}

type AnyRow = Record<string, unknown>
const str = (v: unknown): string | undefined => (v == null ? undefined : String(v))
const num = (v: unknown): number => (v == null ? 0 : Number(v))

function tokens(json: unknown): TokenUsage {
  try {
    if (typeof json !== "string") return emptyTokens()
    const t = JSON.parse(json) as Partial<TokenUsage>
    return {
      input: Number(t.input ?? 0),
      output: Number(t.output ?? 0),
      reasoning: Number(t.reasoning ?? 0),
      cacheRead: Number(t.cacheRead ?? 0),
      cacheWrite: Number(t.cacheWrite ?? 0),
    }
  } catch {
    return emptyTokens()
  }
}

function sessionFrom(r: AnyRow): Session {
  return {
    sessionID: String(r.session_id),
    parentID: str(r.parent_id),
    projectID: str(r.project_id),
    directory: str(r.directory),
    title: str(r.title),
    agent: str(r.agent),
    providerID: str(r.provider_id),
    modelID: str(r.model_id),
    source: String(r.source),
    timeCreated: num(r.time_created),
    timeUpdated: num(r.time_updated),
    outcome: str(r.outcome),
  }
}

function turnFrom(r: AnyRow): Turn {
  return {
    sessionID: String(r.session_id),
    messageID: String(r.message_id),
    agent: str(r.agent),
    providerID: str(r.provider_id),
    modelID: str(r.model_id),
    finish: str(r.finish),
    cost: num(r.cost),
    tokens: tokens(r.tokens_json),
    timeStarted: opt(r.time_started),
    timeEnded: opt(r.time_ended),
    firstTokenLatencyMs: opt(r.first_token_latency_ms),
    files: safeArray(r.files),
    error: str(r.error),
    seq: num(r.seq),
  }
}

function toolFrom(r: AnyRow): ToolCall {
  return {
    sessionID: String(r.session_id),
    messageID: String(r.message_id),
    toolID: String(r.tool_id),
    name: str(r.name) ?? "tool",
    inputSummary: str(r.input_summary),
    status: String(r.status) as ToolCall["status"],
    outputText: str(r.output_text),
    error: str(r.error),
    timeCalled: opt(r.time_called),
    timeEnded: opt(r.time_ended),
  }
}

function compactionFrom(r: AnyRow): Compaction {
  return {
    sessionID: String(r.session_id),
    eventID: String(r.event_id),
    reason: str(r.reason),
    timeStarted: opt(r.time_started),
    timeEnded: opt(r.time_ended),
    cost: opt(r.cost),
    tokens: r.tokens_json ? tokens(r.tokens_json) : undefined,
    seq: num(r.seq),
  }
}

function auxFrom(r: AnyRow): AuxUsage {
  return {
    sessionID: String(r.session_id),
    eventID: String(r.event_id),
    source: str(r.source),
    cost: num(r.cost),
    tokens: tokens(r.tokens_json),
  }
}

const opt = (v: unknown): number | undefined => (v == null ? undefined : Number(v))

function safeArray(json: unknown): string[] | undefined {
  try {
    if (typeof json !== "string") return undefined
    const v = JSON.parse(json)
    return Array.isArray(v) ? (v as string[]) : undefined
  } catch {
    return undefined
  }
}
