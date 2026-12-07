import type { Controller, HttpRequest, HttpResponse } from "./protocols.ts"
import { ok } from "./protocols.ts"
import type { ListSessions } from "../../application/use-cases/list-sessions.ts"

export type SessionsResponse = {
  sessions: Awaited<ReturnType<ListSessions["execute"]>>
  /** `version` is the host OpenCode build, not tokentrail's own package version. */
  server: { version: string; port: number; dbPath: string }
}

export class SessionsController implements Controller {
  private readonly listSessions: ListSessions
  private readonly serverInfo: { version: string; port: number; dbPath: string }

  constructor(listSessions: ListSessions, serverInfo: { version: string; port: number; dbPath: string }) {
    this.listSessions = listSessions
    this.serverInfo = serverInfo
  }

  matches(request: HttpRequest): boolean {
    return request.method === "GET" && request.path === "/api/sessions"
  }

  async handle(): Promise<HttpResponse> {
    const sessions = await this.listSessions.execute()
    const response: SessionsResponse = { sessions, server: this.serverInfo }
    return ok(response)
  }
}
