// Use case: day-1 loop closure. Turn a Token Smell back into the model as a
// concrete request for a 3-line AGENTS.md patch. Returns the prompt text; the
// caller decides how it reaches the model (in-session command, UI button).

import type { AnalyzeSession } from "./analyze-session.ts"
import type { TokenSmell } from "../../domain/entities/smell.ts"

export interface BuildAgentsPatch {
  execute(request: { sessionID: string; smell?: number }): Promise<
    | {
        ok: true
        prompt: string
        smells: TokenSmell[]
        chosen?: TokenSmell
        sessionID: string
      }
    | { ok: false; reason: string }
  >
}

export class BuildAgentsPatchUseCase implements BuildAgentsPatch {
  private readonly analyzeSession: AnalyzeSession

  constructor(analyzeSession: AnalyzeSession) {
    this.analyzeSession = analyzeSession
  }

  async execute({ sessionID, smell }: { sessionID: string; smell?: number }): Promise<
    | { ok: true; prompt: string; smells: TokenSmell[]; chosen?: TokenSmell; sessionID: string }
    | { ok: false; reason: string }
  > {
    const analysis = await this.analyzeSession.execute({ sessionID })
    if (!analysis) return { ok: false, reason: `No trace found for session ${sessionID}` }
    if (!analysis.smells.length) {
      return { ok: false, reason: "No token smells found in this session — nothing to patch yet." }
    }

    const chosen = smell !== undefined ? analysis.smells[smell] : analysis.smells[0]
    if (!chosen) return { ok: false, reason: `No smell #${smell} in this session.` }

    const prompt = buildPrompt(analysis.session.title ?? "session", chosen, analysis.smells)
    return { ok: true, prompt, smells: analysis.smells, chosen, sessionID }
  }
}

function buildPrompt(sessionTitle: string, chosen: TokenSmell, all: TokenSmell[]): string {
  const lines = all.map((s, i) => `${i}. [${s.severity}] ${s.title} — ${s.detail}`)
  return [
    `You are acting as TokenTrail's patch assistant. The session "${sessionTitle}" triggered the following token-efficiency smell:`,
    "",
    `- kind: ${chosen.kind}`,
    `- title: ${chosen.title}`,
    `- detail: ${chosen.detail}`,
    "",
    "All smells in this session for context:",
    ...lines,
    "",
    "Respond with ONLY a 3-line patch for my project's AGENTS.md. One line per rule, imperative voice, no markdown fences, no preamble, no explanation.",
    "Each line must be a concrete behavioral rule an agent can follow, aimed at the smell above (for example: cap or stream large shell outputs, avoid re-reading unchanged files, pin tool schemas).",
  ].join("\n")
}
