// Use case: the across-sessions overview — recurring trap clusters, the
// model routing table, and per-session smell kinds for the heatmap.
// Bounded: analyzes the most recent sessions only, on demand.

import type { TraceRepository } from "../ports/trace-repository.ts"
import type { AnalyzeSession } from "./analyze-session.ts"
import { clusterTraps, type SessionSmells, type TrapCluster } from "../../domain/rules/traps.ts"
import { routingTable, type RoutingRow } from "../../domain/rules/routing.ts"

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
  routing: RoutingRow[]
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

    return {
      traps: clusterTraps(forClustering),
      routing: routingTable(summaries),
      sessions: rows,
      analyzedSessions: rows.length,
    }
  }
}
