// Use case: group traced sessions into projects. A project is the working
// directory a session ran in — the same scope the OpenChamber companion
// filters by, and the scope a project link points at.

import type { TraceRepository } from "../ports/trace-repository.ts"

export type ProjectSummary = {
  /** The project's working directory: its identity in the trail. */
  directory: string
  sessions: number
  steps: number
  /** Session cost including auxiliary and compaction spend. */
  cost: number
  /** Prompt + output tokens, uncached and cached together. */
  tokens: number
  lastActivity: number
}

export interface ListProjects {
  execute(): Promise<ProjectSummary[]>
}

export class ListProjectsUseCase implements ListProjects {
  private readonly traces: TraceRepository

  constructor(traces: TraceRepository) {
    this.traces = traces
  }

  async execute(): Promise<ProjectSummary[]> {
    const sessions = await this.traces.listSessions()
    const projects = new Map<string, ProjectSummary>()

    for (const session of sessions) {
      const directory = session.directory || session.projectID
      if (!directory) continue
      let project = projects.get(directory)
      if (!project) {
        project = { directory, sessions: 0, steps: 0, cost: 0, tokens: 0, lastActivity: 0 }
        projects.set(directory, project)
      }
      project.sessions += 1
      project.steps += session.steps
      project.cost += session.cost + session.auxCost + session.compactionCost
      project.tokens += session.input + session.output
      if (session.lastActivity > project.lastActivity) project.lastActivity = session.lastActivity
    }

    return [...projects.values()].sort((a, b) => b.lastActivity - a.lastActivity)
  }
}
