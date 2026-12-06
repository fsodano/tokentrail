import type { Controller, HttpRequest, HttpResponse } from "./protocols.ts"
import { notFound, ok } from "./protocols.ts"
import type { AnalyzeSession } from "../../application/use-cases/analyze-session.ts"
import type { SessionTrace, Compaction } from "../../domain/entities/trace.ts"
import type { PromptMutation } from "../../domain/entities/mutation.ts"

export type AnalysisResponse = {
  analysis: Awaited<ReturnType<AnalyzeSession["execute"]>>
  compactions: Pick<Compaction, "seq" | "reason" | "timeEnded">[]
  mutations: PromptMutation[]
}

export class AnalysisController implements Controller {
  private readonly analyzeSession: AnalyzeSession
  private readonly getTrace: (sessionID: string) => Promise<SessionTrace | undefined>

  constructor(
    analyzeSession: AnalyzeSession,
    getTrace: (sessionID: string) => Promise<SessionTrace | undefined>,
  ) {
    this.analyzeSession = analyzeSession
    this.getTrace = getTrace
  }

  matches(request: HttpRequest): boolean {
    return request.method === "GET" && /^\/api\/sessions\/[^/]+$/.test(request.path)
  }

  async handle(request: HttpRequest): Promise<HttpResponse> {
    const sessionID = decodeURIComponent(request.path.split("/")[3] ?? "")
    if (!sessionID) return notFound("missing session id")
    const analysis = await this.analyzeSession.execute({ sessionID })
    if (!analysis) return notFound(`no trace for session ${sessionID}`)
    const trace = await this.getTrace(sessionID)
    return ok({
      analysis,
      compactions: (trace?.compactions ?? []).map((c) => ({ seq: c.seq, reason: c.reason, timeEnded: c.timeEnded })),
      mutations: trace?.mutations ?? [],
    } satisfies AnalysisResponse)
  }
}
