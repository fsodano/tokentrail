// Composition root: the only layer that knows every concrete adapter. It
// wires ports to implementations and starts the runtime-facing pieces
// (event ingestion, UI server, command). OpenCode-specific context arrives
// through a structural interface so nothing here imports runtime internals.

import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { exists, mkdir } from "node:fs/promises"
import { SqliteTraceRepository } from "../infrastructure/db/sqlite-trace-repository.ts"
import { OpencodeV2Ingestion } from "../infrastructure/opencode/ingestion.ts"
import { NudgeEngine } from "../infrastructure/opencode/nudges.ts"
import { OpencodePriceProvider } from "../infrastructure/opencode/price-provider.ts"
import { OpencodeSessionPrompter } from "../infrastructure/opencode/session-prompter.ts"
import { registerTokentrailCommands } from "../infrastructure/opencode/command.ts"
import { GitRoiEngine } from "../infrastructure/opencode/git-roi.ts"
import { serveUi, type UiServer } from "../infrastructure/http/server.ts"
import { AnalyzeSessionUseCase } from "../application/use-cases/analyze-session.ts"
import { ListSessionsUseCase } from "../application/use-cases/list-sessions.ts"
import { BuildAgentsPatchUseCase } from "../application/use-cases/build-agents-patch.ts"
import { estimateCostUsd, promptSize } from "../domain/rules/cost.ts"
import type { PriceProvider } from "../application/ports/price-provider.ts"
import { SessionsController } from "../presentation/controllers/sessions-controller.ts"
import { AnalysisController } from "../presentation/controllers/analysis-controller.ts"
import { PatchController } from "../presentation/controllers/patch-controller.ts"
import { OverviewController } from "../presentation/controllers/overview-controller.ts"
import { ProjectsController } from "../presentation/controllers/projects-controller.ts"
import { MetricsController } from "../presentation/controllers/metrics-controller.ts"
import { BuildOverviewUseCase } from "../application/use-cases/overview.ts"
import { ListProjectsUseCase } from "../application/use-cases/list-projects.ts"
import { BuildMetricsUseCase, RecordRuleMarkerUseCase } from "../application/use-cases/metrics.ts"
import { Links } from "../presentation/links.ts"
import type { TraceRepository } from "../application/ports/trace-repository.ts"

/** Structural view of the OpenCode V2 plugin context. */
export type RuntimeContext = {
  app: { version: string }
  location?: { directory?: string }
  options: unknown
  event: { subscribe: (options: { types: string[]; signal: AbortSignal }) => AsyncIterable<unknown> }
  model: { list: () => Promise<unknown> }
  session: {
    prompt: (input: Record<string, unknown>) => Promise<unknown>
    context: (input: { sessionID: string }) => Promise<unknown>
    instructions: {
      entry: {
        put: (input: { sessionID: string; key: string; value: string }) => Promise<void>
        remove: (input: { sessionID: string; key: string }) => Promise<void>
      }
    }
  }
  vcs: { status: () => Promise<unknown> }
  command: { transform: (cb: (editor: unknown) => void) => Promise<void> }
}

export type Container = {
  dbPath: string
  port: number
  ui?: UiServer
  dispose(): Promise<void>
}

export type TokentrailOptions = {
  /** `false` turns the plugin into a no-op for this load (per-project opt-out). */
  enabled?: boolean
  port?: number
  dbPath?: string
  nudges?: boolean
}

const DEFAULT_PORT = 4319
const DEFAULT_DB = "~/.tokentrail/traces.db"

/**
 * The events after which a session's snapshot is recomputed.
 *
 * A run start marks the session incomplete, and a terminal end event means
 * the session's history is known. A duplicate end event recomputes the same
 * snapshot, so redelivered events do not double-count.
 */
const REFRESH_EVENTS = new Set([
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.idle",
])

export async function buildContainer(ctx: RuntimeContext): Promise<Container> {
  const options = (typeof ctx.options === "object" && ctx.options !== null ? ctx.options : {}) as TokentrailOptions
  const dbPath = resolve(options.dbPath ?? DEFAULT_DB.replace("~", homedir()))
  const port = options.port ?? DEFAULT_PORT
  const log = (line: string) => console.error(line)
  const directory = ctx.location?.directory

  // Opt-out: `enabled: false` in the plugin options, or a `.tokentrail-disable`
  // marker file in the project, keeps OpenCode free of any tokentrail wiring.
  const disabled = options.enabled === false || (directory ? await exists(join(directory, ".tokentrail-disable")) : false)
  if (disabled) {
    log("[tokentrail] disabled for this project (enabled:false or .tokentrail-disable) — no db, no server, no nudges")
    return {
      dbPath,
      port,
      async dispose(): Promise<void> {},
    }
  }

  // The default db lives under ~/.tokentrail, which may not exist on a first
  // global install: create it, or the repository open fails silently.
  await mkdir(dirname(dbPath), { recursive: true })
  const repo: TraceRepository = await SqliteTraceRepository.open(dbPath)

  // ingestion: V2 event stream -> trace repository
  const prices = new OpencodePriceProvider(() => ctx.model.list())
  const nudgesEnabled = options.nudges !== false
  const ingestion = new OpencodeV2Ingestion(repo, prices, { nudgesEnabled })
  const nudges = nudgesEnabled ? new NudgeEngine(repo, ctx.session.instructions.entry) : undefined
  const gitRoi = new GitRoiEngine(repo, () => ctx.vcs.status(), ctx.location?.directory)

  // use cases
  const analyzeSession = new AnalyzeSessionUseCase(repo, prices)
  const listSessions = new ListSessionsUseCase(repo)
  const listProjects = new ListProjectsUseCase(repo)
  const buildPatch = new BuildAgentsPatchUseCase(analyzeSession)
  const buildOverview = new BuildOverviewUseCase(repo, analyzeSession)
  const buildMetrics = new BuildMetricsUseCase(repo)
  const recordMarker = new RecordRuleMarkerUseCase(repo)
  const prompter = new OpencodeSessionPrompter((input) => ctx.session.prompt(input))

  const controller = new AbortController()

  // Turns recorded before cost ingestion worked (or without a price) carry 0;
  // price them once from today's registry so existing history stops showing $0.
  //
  // The metric snapshots depend on the repaired costs, so the refresh is
  // chained after the repair instead of racing it: a snapshot written before
  // the repair would carry the unrepaired numbers forever.
  //
  // The pass is cursor-based: a turn whose model has no price cannot be
  // repaired, and a query that always returned the same first page would ask
  // about that turn forever and never reach the ones behind it.
  const repair = (async () => {
    let cursor = { timeEnded: -1, sessionID: "", messageID: "" }
    let fixed = 0
    for (;;) {
      const missing = await repo.turnsMissingCostPage(cursor, 500)
      if (!missing.length) break
      for (const turn of missing) {
        cursor = { timeEnded: turn.timeEnded ?? -1, sessionID: turn.sessionID, messageID: turn.messageID }
        if (!turn.providerID || !turn.modelID) continue
        const price = await prices.priceFor(turn.providerID, turn.modelID, promptSize(turn.tokens))
        if (!price) continue
        const cost = estimateCostUsd(turn.tokens, price)
        if (cost > 0) {
          await repo.updateTurnCost(turn.sessionID, turn.messageID, cost)
          fixed++
        }
      }
      if (missing.length < 500) break
    }
    if (fixed) log(`[tokentrail] estimated cost for ${fixed} turn(s) stored without one`)
  })()

  // The repair pass must never reject: a failed pricing run still leaves the
  // snapshot refresh to run, with whatever costs the database already holds.
  const repaired = repair.then(
    () => undefined,
    (err) => {
      log(`[tokentrail] cost backfill failed: ${describe(err)}`)
    },
  )

  // The startup backfill: refresh every stored session's snapshot once the
  // repair pass is done. The inner catch keeps the promise from ever
  // rejecting, so nothing is left dangling.
  const backfill = (async () => {
    await repaired
    try {
      const refreshed = await buildMetrics.refreshAll()
      if (refreshed) log(`[tokentrail] refreshed ${refreshed} metric snapshot(s)`)
    } catch (err) {
      log(`[tokentrail] metric snapshot refresh failed: ${describe(err)}`)
    }
  })()

  /**
   * Refresh one session's snapshot after a run event.
   *
   * The end events are the point where the session's full history is known:
   * a start event marks it incomplete, and a duplicate end event recomputes
   * the same snapshot.
   *
   * The refresh waits for the startup backfill, so a live write cannot race
   * the backfill's write of the same session.
   */
  const refreshSnapshotFor = async (event: {
    type: string
    data: Record<string, unknown>
  }): Promise<void> => {
    if (!REFRESH_EVENTS.has(event.type)) return
    const sessionID = typeof event.data.sessionID === "string" ? event.data.sessionID : undefined
    if (!sessionID) return
    await backfill
    try {
      await buildMetrics.refresh(sessionID)
    } catch (err) {
      log(`[tokentrail] metric snapshot refresh failed for ${sessionID}: ${describe(err)}`)
    }
  }

  const pump = (async () => {
    const types = [...ingestion.eventTypes()]
    for await (const event of ctx.event.subscribe({
      types,
      signal: controller.signal,
    })) {
      const e = event as { type: string; created: number; location?: { directory?: string }; data: Record<string, unknown> }
      await ingestion.handle(e)
      if (nudges) await nudges.handle(e)
      await gitRoi.handle(e)
      await refreshSnapshotFor(e)
    }
  })()
  pump.catch((err) => {
    if (!controller.signal.aborted) log(`[tokentrail] event stream stopped: ${describe(err)}`)
  })

  // presentation
  // The canonical origin every link is built from: the dashboard is served on
  // localhost, and the links have to work outside this process (the OpenChamber
  // companion opens them in a browser).
  const links = new Links(`http://localhost:${port}`)
  const controllers = [
    new SessionsController(listSessions, { version: ctx.app.version, port, dbPath }, links),
    new AnalysisController(
      analyzeSession,
      (sessionID) => repo.getTrace(sessionID),
      (sessionID) => repo.listNudges(sessionID),
      async (sessionID) => {
        const snap = await repo.latestVcsSnapshot(sessionID)
        return snap ? { time: snap.time, count: snap.fileCount, names: snap.files } : undefined
      },
      links,
    ),
    new PatchController(buildPatch, prompter),
    new OverviewController(buildOverview, links),
    new ProjectsController(listProjects, links),
    new MetricsController(buildMetrics, recordMarker, repo),
  ]

  // UI server (another instance may already hold the port; traces still land in the shared db)
  const ui = await serveUi({ port, controllers, log })

  // in-session commands
  await registerTokentrailCommands(
    (cb) => ctx.command.transform(cb as (editor: unknown) => void),
    {
      buildPatch,
      prompter,
      sessionContext: (input) => ctx.session.context(input),
      directory: ctx.location?.directory,
    },
  )

  return {
    dbPath,
    port,
    ui,
    async dispose(): Promise<void> {
      controller.abort()
      // stop serving first: a reloaded plugin instance must not leave a UI
      // server behind that holds a closed repository
      if (ui) await ui.close()
      // let the startup chain finish before the database closes under it: a
      // refresh running against a closed repository would log a failure that
      // says nothing about the user's data
      await backfill
      await repo.close()
    },
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
