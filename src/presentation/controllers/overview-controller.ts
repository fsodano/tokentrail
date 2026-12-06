import type { Controller, HttpRequest, HttpResponse } from "./protocols.ts"
import { ok } from "./protocols.ts"
import type { BuildOverview, Overview } from "../../application/use-cases/overview.ts"

export class OverviewController implements Controller {
  private readonly buildOverview: BuildOverview

  constructor(buildOverview: BuildOverview) {
    this.buildOverview = buildOverview
  }

  matches(request: HttpRequest): boolean {
    return request.method === "GET" && request.path === "/api/overview"
  }

  async handle(): Promise<HttpResponse> {
    const overview: Overview = await this.buildOverview.execute()
    return ok(overview)
  }
}
