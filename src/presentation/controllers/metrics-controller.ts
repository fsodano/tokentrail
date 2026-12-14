// The metrics API: the session series of a directory, and the rule markers
// a user declares. Presentation only — it parses the request, calls the use
// cases and returns JSON.

import type { Controller, HttpRequest, HttpResponse } from "./protocols.ts"
import { badRequest, notFound, ok } from "./protocols.ts"
import type { BuildMetrics, RecordRuleMarker } from "../../application/use-cases/metrics.ts"
import type { TraceRepository } from "../../application/ports/trace-repository.ts"

export type MarkerRequest = {
  directory?: string
  ruleLabel?: string
}

export class MetricsController implements Controller {
  private readonly buildMetrics: BuildMetrics
  private readonly recordMarker: RecordRuleMarker
  private readonly repo: TraceRepository

  constructor(buildMetrics: BuildMetrics, recordMarker: RecordRuleMarker, repo: TraceRepository) {
    this.buildMetrics = buildMetrics
    this.recordMarker = recordMarker
    this.repo = repo
  }

  matches(request: HttpRequest): boolean {
    if (request.method === "GET") return request.path === "/api/metrics"
    if (request.method === "POST") return request.path === "/api/metrics/markers"
    return false
  }

  async handle(request: HttpRequest): Promise<HttpResponse> {
    if (request.method === "POST") return this.post(request)
    return this.get(request)
  }

  /**
   * `GET /api/metrics?directory=<raw directory>&markerId=<optional>&granularity=<optional>`.
   *
   * The directory is the raw `sessions.directory` value: not the UI's hashed
   * `projectKey()` and not a `project_id` fallback.
   */
  private async get(request: HttpRequest): Promise<HttpResponse> {
    const directory = request.query.get("directory")
    if (!directory) return badRequest("directory required")

    // The granularity names the x-axis: one point per session, per UTC day
    // or per UTC week. Anything else is a bad request, because a silently
    // substituted axis would mislabel every point on it. An empty value
    // means "no choice", which is the session series.
    const requested = request.query.get("granularity")
    const granularity = requested ? requested : "session"
    if (granularity !== "session" && granularity !== "day" && granularity !== "week") {
      return badRequest(
        `granularity "${granularity}" is not supported; use "session", "day" or "week"`,
      )
    }

    const known = await this.repo.listKnownDirectories()
    if (!known.includes(directory)) return notFound(`unknown directory: ${directory}`)

    const markerId = request.query.get("markerId")
    if (markerId) {
      const marker = await this.repo.getRuleMarker(markerId)
      if (!marker) return notFound(`unknown marker: ${markerId}`)
      if (marker.directory !== directory) {
        return notFound(`marker ${markerId} does not belong to directory ${directory}`)
      }
    }

    const series = await this.buildMetrics.execute({
      directory,
      granularity,
      ...(markerId ? { markerId } : {}),
    })
    return ok(series)
  }

  /**
   * `POST /api/metrics/markers` — record the time a project instruction
   * became effective. The server stamps the time; the caller sends the raw
   * directory and the label.
   */
  private async post(request: HttpRequest): Promise<HttpResponse> {
    const body = request.body
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return badRequest("body must be a JSON object")
    }
    const { directory, ruleLabel } = body as MarkerRequest
    if (typeof directory !== "string" || !directory.trim()) {
      return badRequest("directory required")
    }
    if (typeof ruleLabel !== "string" || !ruleLabel.trim()) {
      return badRequest("ruleLabel required")
    }

    // The marker needs a filesystem path to an AGENTS.md: a project id is
    // not one, so a session with only a project id cannot be marked.
    const known = await this.repo.listKnownDirectories()
    if (!known.includes(directory)) return notFound(`unknown directory: ${directory}`)

    const marker = await this.recordMarker.execute({ directory, ruleLabel: ruleLabel.trim() })
    return {
      status: 201,
      json: {
        markerID: marker.markerID,
        directory: marker.directory,
        ruleLabel: marker.ruleLabel,
        markedAt: marker.markedAt,
      },
    }
  }
}
