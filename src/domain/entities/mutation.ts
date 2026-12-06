// A prompt mutation is any change that can reshape the model's prompt and
// break prompt caching mid-session: instruction edits, config changes,
// agent/model switches, MCP state changes. Domain entity + cliff correlation.

export type MutationKind = "instructions" | "config" | "model" | "agent" | "mcp"

export type PromptMutation = {
  id: string
  /** empty string for location-global events (config, mcp) */
  sessionID: string
  kind: MutationKind
  time: number
  detail?: string
}

/** The mutation most likely responsible for a cliff at `atMs`. */
export function nearestMutationBefore(
  atMs: number,
  mutations: PromptMutation[],
  maxBeforeMs = 600_000,
): PromptMutation | undefined {
  let best: PromptMutation | undefined
  for (const m of mutations) {
    if (m.time > atMs) continue
    if (atMs - m.time > maxBeforeMs) continue
    if (!best || m.time > best.time) best = m
  }
  return best
}
