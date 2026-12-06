// Live mid-session nudges. The engine observes the same event stream as the
// ingestion adapter, runs the pure tracker from domain/rules/nudges, and
// injects guidance as a session instruction entry — announced to the model at
// the next step boundary, removed when the session goes idle.

import type { TraceRepository } from "../../application/ports/trace-repository.ts"
import { createNudgeTracker, type NudgeTracker, type ToolObservation } from "../../domain/rules/nudges.ts"

export const NUDGE_KEY = "tokentrail-nudge"

type AnyEvent = {
  type: string
  created: number
  data: Record<string, unknown>
}

type InstructionsApi = {
  put: (input: { sessionID: string; key: string; value: string }) => Promise<void>
  remove: (input: { sessionID: string; key: string }) => Promise<void>
}

export class NudgeEngine {
  private readonly repo: TraceRepository
  private readonly instructions: InstructionsApi
  private trackers = new Map<string, NudgeTracker>()
  private toolNames = new Map<string, string>()
  private toolInputs = new Map<string, string>()

  constructor(repo: TraceRepository, instructions: InstructionsApi) {
    this.repo = repo
    this.instructions = instructions
  }

  async handle(event: AnyEvent): Promise<void> {
    try {
      const sessionID = str(event.data.sessionID)
      if (!sessionID) return
      switch (event.type) {
        case "session.created":
        case "session.execution.started":
          // every run starts with fresh counters
          this.trackers.set(sessionID, createNudgeTracker())
          return
        case "session.tool.input.started":
          this.toolNames.set(`${sessionID}:${str(event.data.id)}`, str(event.data.name) ?? "tool")
          return
        case "session.tool.called": {
          const summary = inputSummary(event.data.input)
          if (summary) this.toolInputs.set(`${sessionID}:${str(event.data.id)}`, summary)
          return
        }
        case "session.tool.success":
          await this.observe(sessionID, str(event.data.id), "success", event)
          return
        case "session.tool.failed":
          await this.observe(sessionID, str(event.data.id), "failed", event)
          return
        case "session.execution.succeeded":
        case "session.execution.failed":
        case "session.execution.interrupted":
        case "session.idle":
          // headless runs never emit session.idle; the execution.* events are
          // the reliable end-of-run markers
          await this.settle(sessionID, num(event.created))
          return
      }
    } catch (err) {
      // nudging must never break the host runtime
      console.error("[tokentrail] nudge engine failed for", event.type, err)
    }
  }

  private async observe(
    sessionID: string,
    toolID: string | undefined,
    status: "success" | "failed",
    event: AnyEvent,
  ): Promise<void> {
    const tracker = this.trackers.get(sessionID)
    if (!toolID || !tracker) return
    const key = `${sessionID}:${toolID}`
    const observation: ToolObservation = {
      name: this.toolNames.get(key) ?? "tool",
      status,
      inputSummary: this.toolInputs.get(key),
      outputText: contentText(event.data.content),
    }
    this.toolInputs.delete(key)
    if (observation.name === "tool") return // name unknown: skip (no advice possible)
    const decision = tracker.observe(observation)
    if (!decision.text) return
    await this.instructions.put({ sessionID, key: NUDGE_KEY, value: decision.text })
    await this.repo.recordNudge({
      sessionID,
      kind: decision.kind ?? "nudge",
      text: decision.text,
      time: num(event.created),
    })
  }

  private async settle(sessionID: string, at: number): Promise<void> {
    await this.instructions.remove({ sessionID, key: NUDGE_KEY }).catch(() => undefined)
    await this.repo.markNudgesRemoved(sessionID, at)
    this.trackers.delete(sessionID)
  }
}

function str(v: unknown): string | undefined {
  return v == null ? undefined : String(v)
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0
}

function inputSummary(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined
  const i = input as Record<string, unknown>
  const first =
    str(i.command) ?? str(i.filePath) ?? str(i.path) ?? str(i.pattern) ?? str(i.query) ?? str(i.description)
  return first?.replace(/\s+/g, " ").slice(0, 160)
}

function contentText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined
  let text = ""
  for (const part of content) {
    const p = part as { type?: string; text?: string }
    if (p?.type === "text" && typeof p.text === "string") text += p.text
  }
  return text || undefined
}
