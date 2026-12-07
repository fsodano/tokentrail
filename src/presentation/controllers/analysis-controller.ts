import type { Controller, HttpRequest, HttpResponse } from "./protocols.ts"
import { notFound, ok } from "./protocols.ts"
import type { AnalyzeSession } from "../../application/use-cases/analyze-session.ts"
import type { SessionTrace, Compaction } from "../../domain/entities/trace.ts"
import type { PromptMutation } from "../../domain/entities/mutation.ts"
import { type LinkView, type Links, type ProjectLinkView } from "../links.ts"

export type NudgeView = { time: number; kind: string; text: string; removedAt?: number }

export type AnalysisResponse = {
  analysis: Awaited<ReturnType<AnalyzeSession["execute"]>>
  compactions: Pick<Compaction, "seq" | "reason" | "timeEnded">[]
  mutations: PromptMutation[]
  nudges: NudgeView[]
  vcsFiles?: { time: number; count: number; names: string[] }
  /** Canonical links to this session and to the project it belongs to. */
} & LinkView & { project?: ProjectLinkView }

export class AnalysisController implements Controller {
  private readonly analyzeSession: AnalyzeSession
  private readonly getTrace: (sessionID: string) => Promise<SessionTrace | undefined>
  private readonly listNudges: (sessionID: string) => Promise<NudgeView[]>
  private readonly latestVcs: (sessionID: string) => Promise<{ time: number; count: number; names: string[] } | undefined>
  private readonly links: Links

  constructor(
    analyzeSession: AnalyzeSession,
    getTrace: (sessionID: string) => Promise<SessionTrace | undefined>,
    listNudges: (sessionID: string) => Promise<NudgeView[]>,
    latestVcs: (sessionID: string) => Promise<{ time: number; count: number; names: string[] } | undefined>,
    links: Links,
  ) {
    this.analyzeSession = analyzeSession
    this.getTrace = getTrace
    this.listNudges = listNudges
    this.latestVcs = latestVcs
    this.links = links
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
    const nudges = await this.listNudges(sessionID)
    const vcs = await this.latestVcs(sessionID)
    const project = trace ? this.links.projectLinkFor(trace.session) : undefined
    return ok({
      analysis,
      compactions: (trace?.compactions ?? []).map((c) => ({ seq: c.seq, reason: c.reason, timeEnded: c.timeEnded })),
      mutations: trace?.mutations ?? [],
      nudges,
      vcsFiles: vcs ? { time: vcs.time, count: vcs.count, names: vcs.names } : undefined,
      path: this.links.sessionPath(sessionID),
      url: this.links.sessionUrl(sessionID),
      ...(project ? { project } : {}),
    } satisfies AnalysisResponse)
  }
}
