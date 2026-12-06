// /tokentrail-fix: in-session command. Feeds the session's top Token Smell
// back to the model and asks for a 3-line AGENTS.md patch.

import type { BuildAgentsPatch } from "../../application/use-cases/build-agents-patch.ts"
import type { SessionPrompter } from "../../application/ports/session-prompter.ts"

export async function registerTokentrailFixCommand(
  commandTransform: (cb: (editor: {
    add: (definition: {
      name: string
      description?: string
      execute: (input: { sessionID: string; prompt: { text?: string }; delivery: "steer" | "queue" }) => Promise<void>
    }) => void
  }) => void) => Promise<void>,
  buildPatch: BuildAgentsPatch,
  prompter: SessionPrompter,
): Promise<void> {
  await commandTransform((editor) => {
    editor.add({
      name: "tokentrail-fix",
      description: "Turn this session's top Token Smell into a 3-line AGENTS.md patch",
      execute: async ({ sessionID, prompt, delivery }) => {
        const arg = (prompt.text ?? "").trim()
        const smellIndex = /^\d+$/.test(arg) ? Number(arg) : undefined
        const result = await buildPatch.execute({ sessionID, smell: smellIndex })
        if (!result.ok) {
          await prompter.prompt(sessionID, `[tokentrail] ${result.reason}`, "queue")
          return
        }
        await prompter.prompt(sessionID, result.prompt, delivery ?? "queue")
      },
    })
  })
}
