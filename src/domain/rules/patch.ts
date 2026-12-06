// Pure extraction of a TokenTrail patch reply from a session transcript.
// The patch prompt asks for ONLY 3 lines; accept 1-6 short plain lines and
// reject anything that looks like prose or markdown fences.

export function extractPatchReply(messages: unknown[]): string[] | undefined {
  // find the last assistant message that follows a tokentrail patch prompt
  let lastPatchPrompt = -1
  let lastAssistant = -1
  for (let i = 0; i < messages.length; i++) {
    const text = messageText(messages[i])
    if (text === undefined) continue
    if (messageRole(messages[i]) === "user" && text.includes("TokenTrail's patch assistant")) lastPatchPrompt = i
    if (messageRole(messages[i]) === "assistant") lastAssistant = i
  }
  if (lastPatchPrompt === -1 || lastAssistant <= lastPatchPrompt) return undefined

  const text = messageText(messages[lastAssistant])
  if (text === undefined) return undefined
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  if (!lines.length || lines.length > 6) return undefined
  if (lines.some((l) => l.startsWith("```") || l.startsWith("# ") || l.length > 240)) return undefined
  if (lines.some((l) => l.split(/\s+/).length > 14)) return undefined
  if (/^(sure|okay|ok\b|of course|here('s| is| are)|certainly|great|done|also|additionally|i('| a)?m|this|the patch)/i.test(lines[0] ?? "")) {
    return undefined
  }
  return lines
}

function messageRole(m: unknown): string | undefined {
  if (typeof m !== "object" || m === null) return undefined
  const msg = m as { role?: unknown; type?: unknown }
  if (typeof msg.role === "string") return msg.role
  if (typeof msg.type === "string") return msg.type
  return undefined
}

function messageText(m: unknown): string | undefined {
  if (typeof m !== "object" || m === null) return undefined
  const msg = m as { parts?: unknown; content?: unknown; text?: unknown }
  if (typeof msg.text === "string") return msg.text
  const parts = Array.isArray(msg.parts) ? msg.parts : Array.isArray(msg.content) ? msg.content : undefined
  if (!parts) return undefined
  const texts: string[] = []
  for (const part of parts) {
    if (typeof part === "object" && part !== null) {
      const p = part as { type?: unknown; text?: unknown }
      if (p.type === "text" && typeof p.text === "string") texts.push(p.text)
    }
  }
  return texts.length ? texts.join("\n") : undefined
}
