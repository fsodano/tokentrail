import type { Controller, HttpRequest, HttpResponse } from "./protocols.ts"
import { badRequest, notFound, ok } from "./protocols.ts"
import type { BuildAgentsPatch } from "../../application/use-cases/build-agents-patch.ts"
import type { SessionPrompter } from "../../application/ports/session-prompter.ts"

export type PatchRequest = {
  sessionID?: string
  smell?: number
  send?: boolean
}

export class PatchController implements Controller {
  private readonly buildPatch: BuildAgentsPatch
  private readonly prompter: SessionPrompter

  constructor(buildPatch: BuildAgentsPatch, prompter: SessionPrompter) {
    this.buildPatch = buildPatch
    this.prompter = prompter
  }

  matches(request: HttpRequest): boolean {
    return request.method === "POST" && request.path === "/api/patch"
  }

  async handle(request: HttpRequest): Promise<HttpResponse> {
    const body = (request.body ?? {}) as PatchRequest
    if (!body.sessionID) return badRequest("sessionID required")
    const result = await this.buildPatch.execute({ sessionID: body.sessionID, smell: body.smell })
    if (!result.ok) return notFound(result.reason)
    if (body.send !== false) {
      await this.prompter.prompt(result.sessionID, result.prompt, "queue")
    }
    return ok({
      ok: true,
      sent: body.send !== false,
      smell: result.chosen?.title,
      prompt: result.prompt,
      smells: result.smells.map((s) => ({ kind: s.kind, title: s.title })),
    })
  }
}
