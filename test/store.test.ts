import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"
import { emptyTokens, type Session } from "../src/domain/entities/trace.ts"
import { AnalyzeSessionUseCase } from "../src/application/use-cases/analyze-session.ts"
import { BuildAgentsPatchUseCase } from "../src/application/use-cases/build-agents-patch.ts"
import { isSessionComplete, latestRun } from "../src/domain/rules/metrics.ts"
import type { PriceProvider } from "../src/application/ports/price-provider.ts"

const dir = mkdtempSync(join(tmpdir(), "tokentrail-"))

const session: Session = {
  sessionID: "s1",
  title: "Fix tests",
  directory: "/work/demo",
  source: "opencode",
  timeCreated: 1000,
  timeUpdated: 2000,
}

function turn(messageID: string, seq: number, over: Partial<Parameters<SqliteTraceRepository["upsertTurn"]>[0]> = {}) {
  return {
    sessionID: "s1",
    messageID,
    cost: 0.01,
    tokens: { ...emptyTokens(), input: 100, output: 20 },
    seq,
    ...over,
  } as Parameters<SqliteTraceRepository["upsertTurn"]>[0]
}

describe("SQLite trace repository", () => {
  test("roundtrip: sessions, turns, tool calls, compactions, seq ordering", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "t1.db"))
    await repo.upsertSession(session)
    await repo.upsertTurn(turn("m1", 0, { timeStarted: 1000 }))
    await repo.upsertTurn(turn("m2", 0, { agent: "plan", modelID: "m2-model", timeStarted: 2000 }))
    await repo.recordFirstToken("s1", "m1", 1500)
    await repo.upsertToolCall({
      sessionID: "s1",
      messageID: "m1",
      toolID: "t1",
      name: "bash",
      status: "failed",
      error: "exit 1",
    })
    await repo.upsertCompaction({ sessionID: "s1", eventID: "c1", reason: "auto", seq: 2, timeEnded: 1234 })

    const trace = await repo.getTrace("s1")
    expect(trace?.session.title).toBe("Fix tests")
    expect(trace?.turns.map((t) => t.messageID)).toEqual(["m1", "m2"]) // seq order
    expect(trace?.turns[0]?.firstTokenLatencyMs).toBe(500)
    expect(trace?.toolCalls[0]?.status).toBe("failed")
    expect(trace?.compactions).toHaveLength(1)

    const summary = (await repo.listSessions()).find((s) => s.sessionID === "s1")
    expect(summary?.steps).toBe(2)
    expect(summary?.cost).toBeCloseTo(0.02, 10)
    expect(summary?.lastAgent).toBe("plan")
    expect(summary?.lastModel).toBe("m2-model")

    // idempotent redelivery: same event again must not duplicate
    await repo.upsertTurn(turn("m1", 0))
    const again = await repo.getTrace("s1")
    expect(again?.turns).toHaveLength(2)

    await repo.close()
  })

  test("backfills a session's directory when session.created was missed", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "t4.db"))
    await repo.upsertSession({ ...session, sessionID: "s4", directory: undefined })
    expect((await repo.listSessions()).find((s) => s.sessionID === "s4")?.directory).toBeUndefined()

    await repo.setSessionDirectory("s4", "/work/late")
    expect((await repo.listSessions()).find((s) => s.sessionID === "s4")?.directory).toBe("/work/late")

    // a known directory is never replaced
    await repo.setSessionDirectory("s4", "/work/other")
    expect((await repo.listSessions()).find((s) => s.sessionID === "s4")?.directory).toBe("/work/late")

    await repo.close()
  })

  test("analysis: reverted spend, delta pricing, smells wired end to end", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "t2.db"))
    await repo.upsertSession({ ...session, sessionID: "s2" })
    await repo.upsertTurn(turn("m1", 0, { sessionID: "s2", cost: 0.05, providerID: "anthropic", modelID: "claude-test" }))
    await repo.upsertTurn(turn("m2", 0, { sessionID: "s2", cost: 0.07, providerID: "anthropic", modelID: "claude-test" }))
    await repo.recordRevert({ sessionID: "s2", kind: "committed", time: 3000, toMessageID: "m1" })
    await repo.upsertToolCall({
      sessionID: "s2",
      messageID: "m2",
      toolID: "t1",
      name: "bash",
      status: "success",
      outputText: "x".repeat(40_000),
    })

    const prices: PriceProvider = { inputPricePerToken: async () => 2e-6, priceFor: async () => undefined }
    const analyze = new AnalyzeSessionUseCase(repo, prices)
    const analysis = await analyze.execute({ sessionID: "s2" })

    expect(analysis?.totals.cost).toBeCloseTo(0.12, 10)
    expect(analysis?.totals.revertedCost).toBeCloseTo(0.07, 10) // m2 was rolled back
    expect(analysis?.smells.some((s) => s.kind === "context_bomb")).toBe(true)
    const bomb = analysis?.smells.find((s) => s.kind === "context_bomb")
    if (bomb && bomb.kind === "context_bomb") expect(bomb.evidence.outputTokens).toBe(10_000)
    expect(analysis?.delta.deltas[0]?.cumulativeCostUsd).toBeDefined()

    const patch = new BuildAgentsPatchUseCase(analyze)
    const built = await patch.execute({ sessionID: "s2" })
    expect(built.ok).toBe(true)
    if (built.ok) expect(built.prompt).toContain("3-line patch")

    const missing = await analyze.execute({ sessionID: "nope" })
    expect(missing).toBeUndefined()

    await repo.close()
  })

  test("patch use case reports clean sessions without a smell", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "t3.db"))
    await repo.upsertSession({ ...session, sessionID: "s3" })
    const prices: PriceProvider = { inputPricePerToken: async () => undefined, priceFor: async () => undefined }
    const analyze = new AnalyzeSessionUseCase(repo, prices)
    const built = await new BuildAgentsPatchUseCase(analyze).execute({ sessionID: "s3" })
    expect(built.ok).toBe(false)
    if (!built.ok) expect(built.reason).toContain("No token smells")
    await repo.close()
  })
})

describe("schema migrations", () => {
  /**
   * A database written by the schema before the metrics columns existed:
   * `runs` has no run order or nudge setting, `tool_calls` and `nudges` have
   * no key columns.
   */
  const LEGACY_SCHEMA = `
CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY, parent_id TEXT, project_id TEXT, directory TEXT, title TEXT,
  agent TEXT, provider_id TEXT, model_id TEXT, source TEXT NOT NULL,
  time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, outcome TEXT
);
CREATE TABLE event_seq (session_id TEXT NOT NULL, key TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (session_id, key));
CREATE TABLE turns (
  session_id TEXT NOT NULL, message_id TEXT NOT NULL, agent TEXT, provider_id TEXT, model_id TEXT,
  finish TEXT, cost REAL NOT NULL DEFAULT 0, tokens_json TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0, reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  time_started INTEGER, time_ended INTEGER, first_token_latency_ms INTEGER, files TEXT, error TEXT,
  seq INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (session_id, message_id)
);
CREATE TABLE tool_calls (
  session_id TEXT NOT NULL, message_id TEXT NOT NULL, tool_id TEXT NOT NULL, name TEXT,
  input_summary TEXT, status TEXT NOT NULL, output_text TEXT, error TEXT, time_called INTEGER,
  time_ended INTEGER, PRIMARY KEY (session_id, message_id, tool_id)
);
CREATE TABLE compactions (
  session_id TEXT NOT NULL, event_id TEXT PRIMARY KEY, reason TEXT, time_started INTEGER,
  time_ended INTEGER, cost REAL, tokens_json TEXT, seq INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE aux_usage (
  session_id TEXT NOT NULL, event_id TEXT PRIMARY KEY, source TEXT, cost REAL NOT NULL DEFAULT 0, tokens_json TEXT
);
CREATE TABLE runs (
  session_id TEXT NOT NULL, status TEXT NOT NULL, time INTEGER NOT NULL, error TEXT,
  PRIMARY KEY (session_id, status, time)
);
CREATE TABLE reverts (
  session_id TEXT NOT NULL, kind TEXT NOT NULL, time INTEGER NOT NULL, to_message_id TEXT, payload TEXT,
  PRIMARY KEY (session_id, kind, time)
);
CREATE TABLE prompts (session_id TEXT NOT NULL, inbox_id TEXT NOT NULL, time INTEGER NOT NULL, PRIMARY KEY (session_id, inbox_id));
CREATE TABLE mutations (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, kind TEXT NOT NULL, time INTEGER NOT NULL, detail TEXT);
CREATE TABLE nudges (
  session_id TEXT NOT NULL, time INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, removed_at INTEGER,
  PRIMARY KEY (session_id, time)
);
CREATE TABLE vcs_snapshots (
  session_id TEXT NOT NULL, time INTEGER NOT NULL, file_count INTEGER NOT NULL, files_json TEXT,
  PRIMARY KEY (session_id, time)
);
`

  const openRaw = async (path: string): Promise<{ exec: (sql: string) => void; run: (sql: string, p: unknown[]) => void; all: <T>(sql: string, p: unknown[]) => T[]; close: () => void }> => {
    const { Database } = await import("bun:sqlite")
    const db = new Database(path, { create: true })
    return {
      exec: (sql) => db.exec(sql),
      run: (sql, p) => db.query(sql).run(...(p as never[])),
      all: <T>(sql: string, p: unknown[]) => db.query(sql).all(...(p as never[])) as T[],
      close: () => db.close(),
    }
  }

  test("a legacy database gains the new columns without losing its rows", async () => {
    const path = join(dir, "legacy.db")
    const raw = await openRaw(path)
    raw.exec(LEGACY_SCHEMA)
    raw.run(
      `INSERT INTO sessions (session_id, source, time_created, time_updated, directory) VALUES (?,?,?,?,?)`,
      ["legacy-1", "opencode", 1000, 2000, "/work/legacy"],
    )
    raw.run(`INSERT INTO runs (session_id, status, time) VALUES (?,?,?)`, ["legacy-1", "started", 1000])
    raw.run(`INSERT INTO runs (session_id, status, time) VALUES (?,?,?)`, ["legacy-1", "succeeded", 2000])
    raw.run(`INSERT INTO nudges (session_id, time, kind, text) VALUES (?,?,?,?)`, [
      "legacy-1",
      1500,
      "thrash_shell",
      "stop retrying",
    ])
    raw.close()

    const repo = await SqliteTraceRepository.open(path)
    // the old rows are still there
    const sessions = await repo.listSessions()
    expect(sessions).toHaveLength(1)
    expect(sessions[0]?.directory).toBe("/work/legacy")

    // the legacy runs got a run order
    const runs = await repo.listRuns("legacy-1")
    expect(runs).toHaveLength(2)
    expect(runs.map((r) => r.runOrder)).toEqual([1, 2])
    // and no known nudge setting: a legacy run predates the column
    expect(runs.every((r) => r.nudgesEnabled === undefined)).toBe(true)

    // the nudge row survived
    expect(await repo.listNudges("legacy-1")).toHaveLength(1)

    await repo.close()
  })

  test("opening a migrated database twice is idempotent", async () => {
    const path = join(dir, "legacy-twice.db")
    const raw = await openRaw(path)
    raw.exec(LEGACY_SCHEMA)
    raw.run(`INSERT INTO sessions (session_id, source, time_created, time_updated) VALUES (?,?,?,?)`, [
      "legacy-1",
      "opencode",
      1000,
      2000,
    ])
    raw.run(`INSERT INTO runs (session_id, status, time) VALUES (?,?,?)`, ["legacy-1", "succeeded", 2000])
    raw.close()

    const first = await SqliteTraceRepository.open(path)
    await first.close()
    const second = await SqliteTraceRepository.open(path)

    // the rows are still there and the run order was not renumbered
    expect((await second.listSessions())).toHaveLength(1)
    expect((await second.listRuns("legacy-1"))[0]?.runOrder).toBe(1)
    await second.close()
  })

  test("a legacy run order is allocated by time", async () => {
    const path = join(dir, "legacy-order.db")
    const raw = await openRaw(path)
    raw.exec(LEGACY_SCHEMA)
    raw.run(`INSERT INTO sessions (session_id, source, time_created, time_updated) VALUES (?,?,?,?)`, [
      "legacy-1",
      "opencode",
      1000,
      2000,
    ])
    raw.run(`INSERT INTO runs (session_id, status, time) VALUES (?,?,?)`, ["legacy-1", "succeeded", 3000])
    raw.run(`INSERT INTO runs (session_id, status, time) VALUES (?,?,?)`, ["legacy-1", "started", 1000])
    raw.close()

    const repo = await SqliteTraceRepository.open(path)
    const runs = await repo.listRuns("legacy-1")
    // the later run has the higher order, whatever the insert order was
    expect(runs[0]?.status).toBe("started")
    expect(runs[0]?.runOrder).toBe(1)
    expect(runs[1]?.status).toBe("succeeded")
    expect(runs[1]?.runOrder).toBe(2)
    await repo.close()
  })

  test("legacy rows sharing a millisecond keep an order that cannot prove which came last", async () => {
    const path = join(dir, "legacy-tie.db")
    const raw = await openRaw(path)
    raw.exec(LEGACY_SCHEMA)
    raw.run(`INSERT INTO sessions (session_id, source, time_created, time_updated) VALUES (?,?,?,?)`, [
      "legacy-1",
      "opencode",
      7000,
      8000,
    ])
    raw.run(`INSERT INTO runs (session_id, status, time) VALUES (?,?,?)`, ["legacy-1", "started", 7000])
    raw.run(`INSERT INTO runs (session_id, status, time) VALUES (?,?,?)`, ["legacy-1", "succeeded", 7000])
    raw.close()

    const repo = await SqliteTraceRepository.open(path)
    const runs = await repo.listRuns("legacy-1")
    // the two rows share one order: the tie stays visible, and a session
    // whose start and end share a millisecond stays incomplete
    expect(runs.map((r) => r.runOrder)).toEqual([1, 1])
    const latest = latestRun(runs)
    expect(latest?.orderKnown).toBe(false)
    expect(isSessionComplete(runs)).toBe(false)
    await repo.close()
  })

  test("the migrated tables carry the key columns of the data model", async () => {
    const path = join(dir, "legacy-columns.db")
    const raw = await openRaw(path)
    raw.exec(LEGACY_SCHEMA)
    raw.close()

    const repo = await SqliteTraceRepository.open(path)
    // the columns the metrics data model adds are present on the migrated
    // tables: the key columns arrive with slice 4, the columns with slice 1
    const { Database } = await import("bun:sqlite")
    const db = new Database(path)
    const columns = (table: string) =>
      db.query(`PRAGMA table_info(${table})`).all().map((r: unknown) => String((r as { name: string }).name))
    expect(columns("runs")).toContain("run_order")
    expect(columns("runs")).toContain("nudges_enabled")
    expect(columns("tool_calls")).toContain("nudge_key")
    expect(columns("nudges")).toContain("trigger_key")
    db.close()
    await repo.close()
  })

  test("a new run row carries its run order and nudge setting", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "new-runs.db"))
    await repo.recordRun({ sessionID: "s1", status: "started", time: 1000, nudgesEnabled: true })
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 2000, nudgesEnabled: true })

    const runs = await repo.listRuns("s1")
    expect(runs[0]?.runOrder).toBe(1)
    expect(runs[0]?.nudgesEnabled).toBe(true)
    expect(runs[1]?.runOrder).toBe(2)
    expect(runs[1]?.nudgesEnabled).toBe(true)
    await repo.close()
  })

  test("a new run does not land on a migrated legacy run's order", async () => {
    const path = join(dir, "legacy-then-new.db")
    const raw = await openRaw(path)
    raw.exec(LEGACY_SCHEMA)
    raw.run(`INSERT INTO sessions (session_id, source, time_created, time_updated) VALUES (?,?,?,?)`, [
      "legacy-1",
      "opencode",
      1000,
      2000,
    ])
    raw.run(`INSERT INTO runs (session_id, status, time) VALUES (?,?,?)`, ["legacy-1", "started", 1000])
    raw.run(`INSERT INTO runs (session_id, status, time) VALUES (?,?,?)`, ["legacy-1", "succeeded", 2000])
    raw.close()

    // the legacy rows are migrated to orders 1 and 2
    const first = await SqliteTraceRepository.open(path)
    expect((await first.listRuns("legacy-1")).map((r) => r.runOrder)).toEqual([1, 2])
    await first.close()

    // a new run continues after them instead of colliding
    const second = await SqliteTraceRepository.open(path)
    await second.recordRun({ sessionID: "legacy-1", status: "idle", time: 3000 })
    const runs = await second.listRuns("legacy-1")
    expect(runs.map((r) => r.runOrder)).toEqual([1, 2, 3])
    expect(runs[2]?.status).toBe("idle")
    await second.close()

    // and the order survives another reopen
    const third = await SqliteTraceRepository.open(path)
    expect((await third.listRuns("legacy-1")).map((r) => r.runOrder)).toEqual([1, 2, 3])
    await third.close()
  })

  test("a modern session's same-millisecond run order survives a reopen", async () => {
    const path = join(dir, "modern-tie.db")
    const repo = await SqliteTraceRepository.open(path)
    // the event sequence ordered a start and an end that share a millisecond
    await repo.recordRun({ sessionID: "s1", status: "started", time: 7000 })
    await repo.recordRun({ sessionID: "s1", status: "succeeded", time: 7000 })
    expect((await repo.listRuns("s1")).map((r) => r.runOrder)).toEqual([1, 2])
    await repo.close()

    // the legacy migration must not renumber them by time
    const reopened = await SqliteTraceRepository.open(path)
    expect((await reopened.listRuns("s1")).map((r) => r.runOrder)).toEqual([1, 2])
    await reopened.close()
  })

  test("the known directories are listed without the 500-session cap", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "directories.db"))
    for (let i = 0; i < 501; i++) {
      await repo.upsertSession({
        sessionID: `s${i}`,
        directory: i === 500 ? "/work/late" : "/work/demo",
        source: "opencode",
        timeCreated: 1000 + i,
        timeUpdated: 2000 + i,
      })
    }
    expect((await repo.listSessions()).length).toBe(500)
    expect((await repo.listKnownDirectories()).sort()).toEqual(["/work/demo", "/work/late"])
    await repo.close()
  })

  test("the session page walks past the 500-session cap", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "paging.db"))
    for (let i = 0; i < 501; i++) {
      await repo.upsertSession({
        sessionID: `s${i}`,
        source: "opencode",
        timeCreated: 1000 + i,
        timeUpdated: 2000 + i,
      })
    }
    const first = await repo.listSessionPage({ timeCreated: -1, sessionID: "" }, 500)
    expect(first).toHaveLength(500)
    const last = first[499]
    const second = await repo.listSessionPage(
      { timeCreated: last?.timeCreated ?? 0, sessionID: last?.sessionID ?? "" },
      500,
    )
    expect(second).toHaveLength(1)
    expect(second[0]?.sessionID).toBe("s500")
    await repo.close()
  })

  test("a snapshot round-trips through the repository", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "snapshot.db"))
    const snapshot = {
      sessionID: "s1",
      directory: "/work/demo",
      firstObservedAt: 1000,
      lastActivityAt: 2000,
      computedAt: 3000,
      definitionVersion: "v1",
      turnCount: 2,
      startTimeAnomaly: false,
      isComplete: true,
      nudgesEnabled: null,
      zeroCostTokenTurns: 0,
      cacheWriteTokens: 40,
      cacheWriteMissingTurns: 0,
      turnCost: 0.5,
      compactionCost: 0.1,
      auxCost: 0.05,
      inputTokens: 1000,
      cachedTokens: 300,
      outputTokens: 200,
      reasoningTokens: 50,
      contextBombCount: 1,
      thrashLoopCount: 0,
      cacheCliffCount: 0,
      blameTopOriginName: "bash",
      blameTopOriginSummary: "cat large.log",
      blameTopOriginShare: 0.4,
      blameWindowSteps: 9,
      nudgeCount: 1,
      nudgeRecurrenceCount: 0,
      nudgeEligibleCount: 1,
      revertCount: 0,
      revertedCost: 0,
    }
    await repo.saveMetricSnapshot(
      snapshot,
      [{ sessionID: "s1", kind: "context_bomb", signature: "bash: cat large.log", occurrences: 1 }],
      [{ sessionID: "s1", agent: "build", providerID: "p", modelID: "m", turnCost: 0.5, turnCount: 2 }],
    )

    const stored = await repo.getMetricSnapshot("s1")
    expect(stored?.turnCost).toBeCloseTo(0.5, 10)
    expect(stored?.cacheWriteTokens).toBe(40)
    expect(stored?.blameTopOriginShare).toBeCloseTo(0.4, 10)
    // a mixed or unknown nudge setting stays null through the round trip
    expect(stored?.nudgesEnabled).toBeNull()

    expect(await repo.listTrapSignatures("s1")).toHaveLength(1)
    expect(await repo.listSpendPairs("s1")).toHaveLength(1)
    expect((await repo.listMetricSnapshots("/work/demo"))).toHaveLength(1)

    // writing the same snapshot again replaces its child rows
    await repo.saveMetricSnapshot(snapshot, [], [])
    expect(await repo.listTrapSignatures("s1")).toHaveLength(0)
    expect(await repo.listSpendPairs("s1")).toHaveLength(0)
    await repo.close()
  })

  test("the per-turn spend pairs of many sessions are read in one query", async () => {
    const repo = await SqliteTraceRepository.open(join(dir, "spend-pairs-many.db"))
    const snapshot = {
      sessionID: "s1",
      directory: "/work/demo",
      firstObservedAt: 1000,
      lastActivityAt: 2000,
      computedAt: 3000,
      definitionVersion: "v1",
      turnCount: 1,
      startTimeAnomaly: false,
      isComplete: true,
      nudgesEnabled: null,
      zeroCostTokenTurns: 0,
      cacheWriteTokens: 0,
      cacheWriteMissingTurns: 0,
      turnCost: 0.5,
      compactionCost: 0,
      auxCost: 0,
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      contextBombCount: 0,
      thrashLoopCount: 0,
      cacheCliffCount: 0,
      blameWindowSteps: 9,
      nudgeCount: 0,
      nudgeRecurrenceCount: null,
      nudgeEligibleCount: 0,
      revertCount: 0,
      revertedCost: 0,
    }
    const other = { ...snapshot, sessionID: "s2" }
    await repo.saveMetricSnapshot(
      snapshot,
      [],
      [{ sessionID: "s1", agent: "build", providerID: "p", modelID: "m-a", turnCost: 0.5, turnCount: 2 }],
    )
    await repo.saveMetricSnapshot(
      other,
      [],
      [{ sessionID: "s2", agent: "build", providerID: "p", modelID: "m-b", turnCost: 0.25, turnCount: 1 }],
    )

    // both sessions' pairs come back in one call
    const both = await repo.listSpendPairsForSessions(["s1", "s2"])
    expect(both).toHaveLength(2)
    expect(both.map((p) => p.sessionID).sort()).toEqual(["s1", "s2"])
    // only the named sessions come back
    const one = await repo.listSpendPairsForSessions(["s1"])
    expect(one).toHaveLength(1)
    expect(one[0]?.modelID).toBe("m-a")
    // an empty list is not a syntax error
    expect(await repo.listSpendPairsForSessions([])).toEqual([])
    await repo.close()
  })
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
