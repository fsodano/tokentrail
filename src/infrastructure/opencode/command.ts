// /tokentrail-fix: in-session command. Feeds the session's top Token Smell
// back to the model and asks for a 3-line AGENTS.md patch.

import type { BuildAgentsPatch } from "../../application/use-cases/build-agents-patch.ts"
import type { SessionPrompter } from "../../application/ports/session-prompter.ts"
import { applyLastPatch } from "./apply-patch.ts"

export async function registerTokentrailCommands(
  commandTransform: (cb: (editor: {
    add: (definition: {
      name: string
      description?: string
      execute: (input: { sessionID: string; prompt: { text?: string }; delivery: "steer" | "queue" }) => Promise<void>
    }) => void
  }) => void) => Promise<void>,
  deps: {
    buildPatch: BuildAgentsPatch
    prompter: SessionPrompter
    sessionContext?: (input: { sessionID: string }) => Promise<unknown>
    directory?: string
  },
): Promise<void> {
  await commandTransform((editor) => {
    editor.add({
      name: "tokentrail-fix",
      description: "Turn this session's top Token Smell into a 3-line AGENTS.md patch",
      execute: async ({ sessionID, prompt, delivery }) => {
        const arg = (prompt.text ?? "").trim()
        const smellIndex = /^\d+$/.test(arg) ? Number(arg) : undefined
        const result = await deps.buildPatch.execute({ sessionID, smell: smellIndex })
        if (!result.ok) {
          await deps.prompter.prompt(sessionID, `[tokentrail] ${result.reason}`, "queue")
          return
        }
        await deps.prompter.prompt(sessionID, result.prompt, delivery ?? "queue")
      },
    })
    if (deps.sessionContext && deps.directory) {
      editor.add({
        name: "tokentrail-apply",
        description: "Append the last tokentrail AGENTS.md patch from this session to AGENTS.md",
        execute: async ({ sessionID }) => {
          const report = await applyLastPatch(deps.sessionContext as (i: { sessionID: string }) => Promise<unknown>, deps.directory as string, sessionID)
          await deps.prompter.prompt(sessionID, report, "queue")
        },
      })
    }
  })
}
