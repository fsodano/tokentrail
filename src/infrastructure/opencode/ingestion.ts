// Ingestion adapter for OpenCode V2: maps the server's public event stream
// onto the trace repository. This is the only place that knows V2 event
// shapes; other agent runtimes add their own adapter against the same port.

import type { TraceRepository } from "../../application/ports/trace-repository.ts"
import type { PriceProvider } from "../../application/ports/price-provider.ts"
import type { TokenUsage, ToolCall, Turn } from "../../domain/entities/trace.ts"
import { emptyTokens } from "../../domain/entities/trace.ts"
import { estimateCostUsd, promptSize } from "../../domain/rules/cost.ts"

const EVENT_TYPES = [
  "session.created",
  "session.renamed",
  "session.instructions.updated",
  "session.model.selected",
  "session.agent.selected",
  "config.updated",
  "mcp.status.changed",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.idle",
  "session.step.started",
  "session.step.first-token",
  "session.step.ended",
  "session.step.failed",
  "session.tool.input.started",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "session.compaction.started",
  "session.compaction.ended",
  "session.compaction.failed",
  "session.usage.recorded",
  "session.revert.staged",
  "session.revert.committed",
  "session.inbox.delivered",
] as const

type AnyEvent = {
  type: string
  id?: string
  created: number
  location?: { directory?: string }
  data: Record<string, unknown>
}

export class OpencodeV2Ingestion {
  private readonly repo: TraceRepository
  private readonly prices?: PriceProvider
  /** Whether live nudges are on for this load; stored on every run start. */
  private readonly nudgesEnabled: boolean
  private toolNames = new Map<string, string>()
  private turnModels = new Map<string, { providerID?: string; modelID?: string }>()
  private directorySeen = new Set<string>()

  constructor(repo: TraceRepository, prices?: PriceProvider, options: { nudgesEnabled?: boolean } = {}) {
    this.repo = repo
    this.prices = prices
    this.nudgesEnabled = options.nudgesEnabled !== false
  }

  eventTypes(): readonly string[] {
    return EVENT_TYPES
  }

  async handle(event: AnyEvent): Promise<void> {
    try {
      // location-global mutations arrive without a sessionID
      if (event.type === "config.updated" || event.type === "mcp.status.changed") {
        const kind: "config" | "mcp" = event.type === "config.updated" ? "config" : "mcp"
        await this.repo.upsertMutation({
          id: str(event.id) ?? `${kind}:${event.created}`,
          sessionID: "",
          kind,
          time: num(event.created),
          detail: kind === "config" ? "config changed" : "mcp state changed",
        })
        return
      }
      const sessionID = str(event.data.sessionID)
      if (!sessionID) return
      // `session.created` may have fired before this adapter subscribed (plugin
      // reload, or a session created before install), leaving the directory
      // null. Any later event carries it, so fill it in once per session.
      const directory = str(event.location?.directory)
      if (directory && !this.directorySeen.has(sessionID)) {
        this.directorySeen.add(sessionID)
        await this.repo.setSessionDirectory(sessionID, directory)
      }
      switch (event.type) {
        case "session.created": {
          const model = event.data.model as { providerID?: string; id?: string } | undefined
          await this.repo.upsertSession({
            sessionID,
            parentID: str(event.data.parentID),
            projectID: str(event.data.projectID) ?? str(event.location?.directory),
            directory: str(event.location?.directory),
            title: str(event.data.title),
            agent: str(event.data.agent),
            providerID: str(model?.providerID),
            modelID: str(model?.id),
            source: "opencode",
            timeCreated: num(event.created),
            timeUpdated: num(event.created),
          })
          return
        }
        case "session.renamed":
          await this.repo.upsertSession({
            sessionID,
            source: "opencode",
            title: str(event.data.title),
            timeCreated: num(event.created),
            timeUpdated: num(event.created),
          })
          return
        case "session.instructions.updated":
          await this.repo.upsertMutation({
            id: str(event.id) ?? `instructions:${event.created}`,
            sessionID,
            kind: "instructions",
            time: num(event.created),
            detail: "session instructions updated",
          })
          return
        case "session.model.selected": {
          const model = event.data.model as { providerID?: string; id?: string } | undefined
          const prev = event.data.previous as { id?: string } | undefined
          await this.repo.upsertMutation({
            id: str(event.id) ?? `model:${event.created}`,
            sessionID,
            kind: "model",
            time: num(event.created),
            detail: `model switched ${prev?.id ? `${prev.id} -> ` : ""}${model?.providerID ?? "?"}/${model?.id ?? "?"}`,
          })
          return
        }
        case "session.agent.selected":
          await this.repo.upsertMutation({
            id: str(event.id) ?? `agent:${event.created}`,
            sessionID,
            kind: "agent",
            time: num(event.created),
            detail: `agent switched to ${str(event.data.agent) ?? "?"}`,
          })
          return
        case "session.execution.started":
          await this.sessionOutcome(sessionID, event, "started")
          return
        case "session.execution.succeeded":
          await this.sessionOutcome(sessionID, event, "succeeded")
          return
        case "session.execution.failed":
          await this.sessionOutcome(sessionID, event, "failed")
          await this.repo.recordRun({
            sessionID,
            status: "failed",
            time: num(event.created),
            error: str((event.data.error as { message?: string })?.message),
            nudgesEnabled: this.nudgesEnabled,
          })
          return
        case "session.execution.interrupted":
          await this.sessionOutcome(sessionID, event, "interrupted")
          await this.repo.recordRun({
            sessionID,
            status: "interrupted",
            time: num(event.created),
            nudgesEnabled: this.nudgesEnabled,
          })
          return
        case "session.idle":
          // A session that goes idle has finished its run: `idle` is a
          // terminal status, so a session whose only end signal is this one
          // counts as complete.
          //
          // The session row keeps its run semantics. `session.idle` is a
          // session-state signal, not a run outcome: a session that already
          // succeeded (or failed) keeps that outcome, because the outcome
          // column feeds the routing table's success rate, and a settled
          // session going idle must not stop counting as settled.
          await this.repo.upsertSession({
            sessionID,
            source: "opencode",
            outcome: await this.idleOutcome(sessionID),
            timeCreated: num(event.created),
            timeUpdated: num(event.created),
          })
          await this.repo.recordRun({
            sessionID,
            status: "idle",
            time: num(event.created),
            nudgesEnabled: this.nudgesEnabled,
          })
          return
        case "session.step.started": {
          const model = event.data.model as { providerID?: string; id?: string } | undefined
          const messageID = str(event.data.assistantMessageID) ?? ""
          if (messageID) this.turnModels.set(messageID, { providerID: str(model?.providerID), modelID: str(model?.id) })
          await this.repo.upsertTurn({
            sessionID,
            messageID,
            agent: str(event.data.agent),
            providerID: str(model?.providerID),
            modelID: str(model?.id),
            cost: 0,
            tokens: emptyTokens(),
            // a started step has no usage yet: its JSON carries no
            // cache-write field, so a step that never ends does not read as
            // "zero cache-write tokens"
            tokensJSON: JSON.stringify({ input: 0, output: 0, reasoning: 0, cacheRead: 0 }),
            timeStarted: num(event.data.started) || num(event.created),
            seq: 0,
          })
          return
        }
        case "session.step.first-token":
          await this.repo.recordFirstToken(sessionID, str(event.data.assistantMessageID) ?? "", num(event.created))
          return
        case "session.step.ended": {
          const messageID = str(event.data.assistantMessageID) ?? ""
          const usage = tokenUsage(event.data.tokens)
          const cost = await this.turnCost(sessionID, messageID, usage.tokens, num(event.data.cost))
          await this.repo.upsertTurn({
            sessionID,
            messageID,
            finish: str(event.data.finish),
            cost,
            tokens: usage.tokens,
            tokensJSON: usage.json,
            timeEnded: num(event.created),
            files: Array.isArray(event.data.files) ? (event.data.files as string[]) : undefined,
            seq: 0,
          })
          return
        }
        case "session.step.failed": {
          const err = event.data.error as { message?: string; type?: string } | undefined
          const usage = tokenUsage(event.data.tokens)
          const messageID = str(event.data.assistantMessageID) ?? ""
          const cost = await this.turnCost(sessionID, messageID, usage.tokens, num(event.data.cost))
          await this.repo.upsertTurn({
            sessionID,
            messageID,
            finish: str(event.data.finish) ?? "error",
            cost,
            tokens: usage.tokens,
            tokensJSON: usage.json,
            timeEnded: num(event.created),
            error: err ? `${err.type ?? "error"}: ${err.message ?? ""}` : "step failed",
            seq: 0,
          })
          return
        }
        case "session.tool.input.started":
          this.toolNames.set(`${sessionID}:${str(event.data.id)}`, str(event.data.name) ?? "tool")
          return
        case "session.tool.called":
          await this.repo.upsertToolCall({
            sessionID,
            messageID: str(event.data.assistantMessageID) ?? "",
            toolID: str(event.data.id) ?? "",
            name: this.toolName(sessionID, str(event.data.id)),
            inputSummary: inputSummary(str(event.data.id), event.data.input),
            status: "called",
            timeCalled: num(event.created),
          })
          return
        case "session.tool.success":
          await this.repo.upsertToolCall({
            sessionID,
            messageID: str(event.data.assistantMessageID) ?? "",
            toolID: str(event.data.id) ?? "",
            name: this.toolName(sessionID, str(event.data.id)),
            status: "success",
            outputText: contentText(event.data.content),
            timeEnded: num(event.created),
          })
          return
        case "session.tool.failed":
          await this.repo.upsertToolCall({
            sessionID,
            messageID: str(event.data.assistantMessageID) ?? "",
            toolID: str(event.data.id) ?? "",
            name: this.toolName(sessionID, str(event.data.id)),
            status: "failed",
            error: str((event.data.error as { message?: string })?.message) ?? "tool failed",
            outputText: contentText(event.data.content),
            timeEnded: num(event.created),
          })
          return
        case "session.compaction.started":
          await this.repo.upsertCompaction({
            sessionID,
            eventID: str(event.id) ?? "",
            reason: str(event.data.reason),
            timeStarted: num(event.created),
            seq: 0,
          })
          return
        case "session.compaction.ended": {
          const usage = tokenUsage(event.data.tokens)
          await this.repo.upsertCompaction({
            sessionID,
            eventID: str(event.id) ?? "",
            reason: str(event.data.reason),
            timeEnded: num(event.created),
            cost: await this.auxCost(sessionID, usage.tokens, num(event.data.cost)),
            tokens: usage.tokens,
            seq: 0,
          })
          return
        }
        case "session.compaction.failed": {
          const usage = tokenUsage(event.data.tokens)
          await this.repo.upsertCompaction({
            sessionID,
            eventID: str(event.id) ?? "",
            reason: str(event.data.reason),
            timeEnded: num(event.created),
            cost: await this.auxCost(sessionID, usage.tokens, num(event.data.cost)),
            tokens: usage.tokens,
            seq: 0,
          })
          return
        }
        case "session.usage.recorded": {
          const source = str(event.data.source)
          if (source === "compaction") return // counted via compaction events
          const usage = tokenUsage(event.data.tokens)
          await this.repo.upsertAuxUsage({
            sessionID,
            eventID: str(event.id) ?? "",
            source: source ?? "aux",
            cost: await this.auxCost(sessionID, usage.tokens, num(event.data.cost)),
            tokens: usage.tokens,
          })
          return
        }
        case "session.revert.staged":
          await this.repo.recordRevert({
            sessionID,
            kind: "staged",
            time: num(event.created),
            payload: safeJson(event.data.revert),
          })
          return
        case "session.revert.committed":
          await this.repo.recordRevert({
            sessionID,
            kind: "committed",
            time: num(event.created),
            toMessageID: str(event.data.to),
          })
          return
        case "session.inbox.delivered":
          await this.repo.recordPrompt({
            sessionID,
            inboxID: str(event.data.inboxID) ?? "",
            time: num(event.created),
          })
          return
      }
    } catch (err) {
      // never let ingestion break the host runtime
      console.error("[tokentrail] ingestion failed for", event.type, err)
    }
  }

  /**
   * The cost to store for a step. OpenCode's event stream reports the step's
   * USD cost; when that is missing or zero (older runtimes, costs that the
   * runtime did not price) estimate it from the step's tokens and the model's
   * pricing, using the same billing math the runtime itself applies.
   */
  private async turnCost(
    sessionID: string,
    messageID: string,
    tokens: TokenUsage,
    reported: number,
  ): Promise<number> {
    if (reported > 0) return reported
    if (!this.prices || !hasTokens(tokens)) return reported
    const model = this.turnModels.get(messageID) ?? (await this.repo.getTurn(sessionID, messageID)) ?? undefined
    if (!model?.providerID || !model?.modelID) return reported
    const price = await this.prices.priceFor(model.providerID, model.modelID, promptSize(tokens))
    return price ? estimateCostUsd(tokens, price) : reported
  }

  /** Same fallback for compaction and aux usage, priced at the session's model. */
  private async auxCost(
    sessionID: string,
    tokens: TokenUsage,
    reported: number,
  ): Promise<number> {
    if (reported > 0) return reported
    if (!this.prices || !hasTokens(tokens)) return reported
    const session = await this.repo.getSession(sessionID)
    if (!session?.providerID || !session.modelID) return reported
    const price = await this.prices.priceFor(session.providerID, session.modelID, promptSize(tokens))
    return price ? estimateCostUsd(tokens, price) : reported
  }

  /**
   * The session outcome to record for an idle event.
   *
   * A settled outcome is kept: `succeeded` and `failed` are what the routing
   * table counts as settled, and a session that succeeded and then went idle
   * must keep counting as settled. Only a session with no settled outcome
   * yet — an idle-only session — records `idle`.
   */
  private async idleOutcome(sessionID: string): Promise<string> {
    const session = await this.repo.getSession(sessionID)
    const outcome = session?.outcome
    if (outcome === "succeeded" || outcome === "failed" || outcome === "interrupted") return outcome
    return "idle"
  }

  private async sessionOutcome(sessionID: string, event: AnyEvent, outcome: string): Promise<void> {
    await this.repo.upsertSession({
      sessionID,
      source: "opencode",
      outcome,
      timeCreated: num(event.created),
      timeUpdated: num(event.created),
    })
    if (outcome === "started") {
      // The effective nudge setting is stored on the run: an empty `nudges`
      // table can mean nudges were disabled, not that there were zero nudges.
      await this.repo.recordRun({
        sessionID,
        status: "started",
        time: num(event.created),
        nudgesEnabled: this.nudgesEnabled,
      })
    } else if (outcome === "succeeded") {
      await this.repo.recordRun({
        sessionID,
        status: "succeeded",
        time: num(event.created),
        nudgesEnabled: this.nudgesEnabled,
      })
    }
  }

  private toolName(sessionID: string, toolID?: string): string {
    if (!toolID) return "tool"
    return this.toolNames.get(`${sessionID}:${toolID}`) ?? "tool"
  }
}

function str(v: unknown): string | undefined {
  return v == null ? undefined : String(v)
}

function num(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v
  // branded values (USD costs) reach the public event stream serialized as
  // numeric strings; plain JSON numbers would lose that nuance
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return 0
}

function hasTokens(tokens: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number }): boolean {
  return tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite > 0
}

/**
 * The token usage of a step, plus the raw JSON to store with it.
 *
 * Cache-write tokens have no column: they live only in the stored JSON. An
 * event that carries no `cache.write` field must keep that absence, or a
 * missing value would be read as a real zero. The raw JSON is what the
 * snapshot later parses to tell "no cache-write tokens" apart from "the
 * field was never reported".
 */
function tokenUsage(v: unknown): { tokens: TokenUsage; json: string } {
  const t = (v ?? {}) as Record<string, unknown>
  const cache = (t.cache ?? {}) as Record<string, unknown>
  const tokens: TokenUsage = {
    input: num(t.input),
    output: num(t.output),
    reasoning: num(t.reasoning),
    cacheRead: num(cache.read),
    cacheWrite: num(cache.write),
  }
  const json = JSON.stringify({
    input: tokens.input,
    output: tokens.output,
    reasoning: tokens.reasoning,
    cacheRead: tokens.cacheRead,
    // only a reported cache-write value is stored: an absent field stays
    // absent, so the snapshot can report it as missing rather than zero
    ...(typeof cache.write === "number" && Number.isFinite(cache.write) ? { cacheWrite: tokens.cacheWrite } : {}),
  })
  return { tokens, json }
}

function contentText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined
  let text = ""
  for (const part of content) {
    const p = part as { type?: string; text?: string; uri?: string; mime?: string }
    if (p?.type === "text" && typeof p.text === "string") text += p.text
    else if (p?.type === "file") text += `\n[file ${p.uri ?? ""} ${p.mime ?? ""}]`
  }
  return text || undefined
}

function inputSummary(toolID: string | undefined, input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined
  const i = input as Record<string, unknown>
  const first =
    str(i.command) ??
    str(i.filePath) ??
    str(i.path) ??
    str(i.pattern) ??
    str(i.url) ??
    str(i.query) ??
    str(i.description) ??
    str(i.prompt)
  if (first) return first.replace(/\s+/g, " ").slice(0, 160)
  try {
    return JSON.stringify(input).slice(0, 160)
  } catch {
    return toolID ? `${toolID} (unprintable input)` : undefined
  }
}

function safeJson(v: unknown): string | undefined {
  try {
    return v === undefined ? undefined : JSON.stringify(v)
  } catch {
    return undefined
  }
}

export type { ToolCall }
