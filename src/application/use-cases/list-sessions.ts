// Use case: list traced sessions for the UI sidebar.

import type { SessionSummary } from "../../domain/entities/trace.ts"
import type { TraceRepository } from "../ports/trace-repository.ts"

export interface ListSessions {
  execute(): Promise<SessionSummary[]>
}

export class ListSessionsUseCase implements ListSessions {
  private readonly traces: TraceRepository

  constructor(traces: TraceRepository) {
    this.traces = traces
  }

  execute(): Promise<SessionSummary[]> {
    return this.traces.listSessions()
  }
}
