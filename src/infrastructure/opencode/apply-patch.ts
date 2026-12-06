// /tokentrail-apply: find the last 3-line AGENTS.md patch the model produced
// for this session and append it to the project's AGENTS.md. Explicit user
// action — the plugin never writes files on its own.

import { appendFile } from "node:fs/promises"
import { join } from "node:path"
import { extractPatchReply } from "../../domain/rules/patch.ts"

type ContextApi = (input: { sessionID: string }) => Promise<unknown>

export async function applyLastPatch(context: ContextApi, directory: string, sessionID: string): Promise<string> {
  const raw = await context({ sessionID })
  const messages = Array.isArray(raw) ? raw : Array.isArray((raw as { data?: unknown })?.data) ? (raw as { data: unknown[] }).data : []
  const lines = extractPatchReply(messages)
  if (!lines) {
    return "[tokentrail] No AGENTS.md patch found in this session yet. Run /tokentrail-fix first, then /tokentrail-apply."
  }
  const stamp = new Date().toISOString().slice(0, 10)
  const block = `\n# tokentrail patch ${stamp} (session ${sessionID.slice(0, 14)})\n${lines.join("\n")}\n`
  await appendFile(join(directory, "AGENTS.md"), block, "utf8")
  return `[tokentrail] Appended ${lines.length} line(s) to AGENTS.md:\n${lines.join("\n")}`
}
