import type { Controller, HttpRequest, HttpResponse } from "./protocols.ts"
import { ok } from "./protocols.ts"
import type { BuildOverview, Overview, SessionOverviewRow } from "../../application/use-cases/overview.ts"
import type { LinkView, Links, ProjectLinkView } from "../links.ts"

export type OverviewRowView = SessionOverviewRow &
  LinkView & {
    /** The project this session belongs to, when its directory is known. */
    project?: ProjectLinkView
  }

export type OverviewResponse = Omit<Overview, "sessions"> & {
  sessions: OverviewRowView[]
  /** Canonical link to the across-sessions page. */
} & LinkView

export class OverviewController implements Controller {
  private readonly buildOverview: BuildOverview
  private readonly links: Links

  constructor(buildOverview: BuildOverview, links: Links) {
    this.buildOverview = buildOverview
    this.links = links
  }

  matches(request: HttpRequest): boolean {
    return request.method === "GET" && request.path === "/api/overview"
  }

  async handle(): Promise<HttpResponse> {
    const overview: Overview = await this.buildOverview.execute()
    const response: OverviewResponse = {
      ...overview,
      sessions: overview.sessions.map((row) => ({
        ...row,
        path: this.links.sessionPath(row.sessionID),
        url: this.links.sessionUrl(row.sessionID),
        ...(row.directory ? { project: this.links.projectLink(row.directory) } : {}),
      })),
      path: this.links.overviewPath(),
      url: this.links.overviewUrl(),
    }
    return ok(response)
  }
}
