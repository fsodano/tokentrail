// Use case: the across-sessions overview — recurring trap clusters, the
// model routing table, and per-session smell kinds for the heatmap.
// Bounded: analyzes the most recent sessions only, on demand.

import type { TraceRepository } from "../ports/trace-repository.ts"
import type { AnalyzeSession } from "./analyze-session.ts"
import { clusterTraps, type SessionSmells, type TrapCluster } from "../../domain/rules/traps.ts"
import { perTurnSpendTable, routingTable, type PerTurnSpendRow, type RoutingRow } from "../../domain/rules/routing.ts"

export const OVERVIEW_SESSION_LIMIT = 60

export type SessionOverviewRow = {
  sessionID: string
  title?: string
  parentID?: string
  /** The project's working directory, so clients can link to the project. */
  directory?: string
  cost: number
  steps: number
  lastActivity: number
  smellKinds: string[]
}

export type Overview = {
  traps: TrapCluster[]
  /** Whole-session attribution: a session's cost is billed to its latest turn's pair. */
  routing: RoutingRow[]
  /** Per-turn attribution: every turn's cost is billed to the pair it ran on. */
  perTurnSpend: PerTurnSpendRow[]
  sessions: SessionOverviewRow[]
  analyzedSessions: number
}

export interface BuildOverview {
  execute(): Promise<Overview>
}

export class BuildOverviewUseCase implements BuildOverview {
  private readonly repo: TraceRepository
  private readonly analyzeSession: AnalyzeSession

  constructor(repo: TraceRepository, analyzeSession: AnalyzeSession) {
    this.repo = repo
    this.analyzeSession = analyzeSession
  }

  async execute(): Promise<Overview> {
    const summaries = (await this.repo.listSessions()).slice(0, OVERVIEW_SESSION_LIMIT)
    const rows: SessionOverviewRow[] = []
    const forClustering: SessionSmells[] = []

    for (const summary of summaries) {
      const analysis = await this.analyzeSession.execute({ sessionID: summary.sessionID })
      if (!analysis) continue
      rows.push({
        sessionID: summary.sessionID,
        title: summary.title,
        parentID: summary.parentID,
        directory: summary.directory,
        cost: summary.cost + summary.auxCost + summary.compactionCost,
        steps: summary.steps,
        lastActivity: summary.lastActivity,
        smellKinds: [...new Set(analysis.smells.map((s) => s.kind))],
      })
      if (analysis.smells.length) {
        forClustering.push({
          sessionID: summary.sessionID,
          title: summary.title,
          smells: analysis.smells,
          cost: summary.cost + summary.auxCost + summary.compactionCost,
        })
      }
    }

    // The per-turn spend series: every turn's own cost, billed to the pair
    // it ran on. It comes from the stored metric snapshots' spend-pair
    // rows, so it covers the same sessions the overview analyzed.
    const spendPairs = await this.repo.listSpendPairsForSessions(summaries.map((s) => s.sessionID))

    return {
      traps: clusterTraps(forClustering),
      routing: routingTable(summaries),
      perTurnSpend: perTurnSpendTable(spendPairs),
      sessions: rows,
      analyzedSessions: rows.length,
    }
  }
}
