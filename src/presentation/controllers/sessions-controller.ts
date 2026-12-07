import type { Controller, HttpRequest, HttpResponse } from "./protocols.ts"
import { ok } from "./protocols.ts"
import type { ListSessions } from "../../application/use-cases/list-sessions.ts"
import type { SessionSummary } from "../../domain/entities/trace.ts"
import { type LinkView, type Links, type ProjectLinkView } from "../links.ts"

export type SessionView = SessionSummary &
  LinkView & {
    /** The project this session belongs to, when its directory is known. */
    project?: ProjectLinkView
  }

export type SessionsResponse = {
  sessions: SessionView[]
  /** `version` is the host OpenCode build, not tokentrail's own package version. */
  server: { version: string; port: number; dbPath: string; baseUrl: string }
}

export class SessionsController implements Controller {
  private readonly listSessions: ListSessions
  private readonly serverInfo: { version: string; port: number; dbPath: string }
  private readonly links: Links

  constructor(
    listSessions: ListSessions,
    serverInfo: { version: string; port: number; dbPath: string },
    links: Links,
  ) {
    this.listSessions = listSessions
    this.serverInfo = serverInfo
    this.links = links
  }

  matches(request: HttpRequest): boolean {
    return request.method === "GET" && request.path === "/api/sessions"
  }

  async handle(): Promise<HttpResponse> {
    const sessions = await this.listSessions.execute()
    const response: SessionsResponse = {
      sessions: sessions.map((session) => this.view(session)),
      server: { ...this.serverInfo, baseUrl: this.links.base },
    }
    return ok(response)
  }

  /** A session plus the canonical links to it and to its project. */
  private view(session: SessionSummary): SessionView {
    const project = this.links.projectLinkFor(session)
    return {
      ...session,
      path: this.links.sessionPath(session.sessionID),
      url: this.links.sessionUrl(session.sessionID),
      ...(project ? { project } : {}),
    }
  }
}
