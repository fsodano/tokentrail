// Use case: analyze one session's trace — totals, Tool Context Delta, Token
// Smells, and Wasted Burn (reverted spend). Pure orchestration of domain
// rules through ports; no framework or storage knowledge.

import type { SessionAnalysis } from "../../domain/entities/smell.ts"
import { analyze } from "../../domain/rules/smells.ts"
import type { PromptMutation } from "../../domain/entities/mutation.ts"
import type { PriceProvider } from "../ports/price-provider.ts"
import type { TraceRepository } from "../ports/trace-repository.ts"

export interface AnalyzeSession {
  execute(request: { sessionID: string }): Promise<SessionAnalysis | undefined>
}

export class AnalyzeSessionUseCase implements AnalyzeSession {
  private readonly traces: TraceRepository
  private readonly prices: PriceProvider

  constructor(traces: TraceRepository, prices: PriceProvider) {
    this.traces = traces
    this.prices = prices
  }

  async execute({ sessionID }: { sessionID: string }): Promise<SessionAnalysis | undefined> {
    const trace = await this.traces.getTrace(sessionID)
    if (!trace) return undefined

    const [inputPrice, revertedCost] = await Promise.all([
      this.price(trace),
      this.revertedCost(trace),
    ])

    return analyze(
      {
        sessionID: trace.session.sessionID,
        title: trace.session.title,
        parentID: trace.session.parentID,
        directory: trace.session.directory,
        agent: trace.session.agent,
        providerID: trace.session.providerID,
        modelID: trace.session.modelID,
        timeCreated: trace.session.timeCreated,
      },
      trace.turns,
      trace.toolCalls,
      trace.compactions,
      {
        inputPricePerToken: inputPrice,
        revertedCost,
        auxCost: trace.auxUsage.reduce((s, a) => s + a.cost, 0),
        mutations: trace.mutations,
      },
    )
  }

  private async price(trace: NonNullable<Awaited<ReturnType<TraceRepository["getTrace"]>>>): Promise<number | undefined> {
    const ref = trace.turns.find((t) => t.providerID && t.modelID)
    if (!ref?.providerID || !ref.modelID) return undefined
    return this.prices.inputPricePerToken(ref.providerID, ref.modelID)
  }
  /**
   * Wasted Burn: spend on steps that a revert later rolled back. A committed
   * revert points at the message history was restored to; every step after
   * it (in trace order) was undone.
   */
  private async revertedCost(trace: NonNullable<Awaited<ReturnType<TraceRepository["getTrace"]>>>): Promise<number> {
    const commits = trace.reverts.filter((r) => r.kind === "committed" && r.toMessageID)
    const last = commits[commits.length - 1]
    if (!last?.toMessageID) return 0
    const order = trace.turns.map((t) => t.messageID)
    const cut = order.indexOf(last.toMessageID)
    if (cut === -1) return 0
    return trace.turns.slice(cut + 1).reduce((s, t) => s + t.cost, 0)
  }
}
