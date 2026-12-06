// SessionPrompter backed by the OpenCode plugin context.

import type { SessionPrompter } from "../../application/ports/session-prompter.ts"

type PromptApi = (input: { sessionID: string; text: string; delivery?: "steer" | "queue" }) => Promise<unknown>

export class OpencodeSessionPrompter implements SessionPrompter {
  private readonly promptApi: PromptApi

  constructor(promptApi: PromptApi) {
    this.promptApi = promptApi
  }

  async prompt(sessionID: string, text: string, delivery: "steer" | "queue" = "queue"): Promise<void> {
    await this.promptApi({ sessionID, text, delivery })
  }
}
