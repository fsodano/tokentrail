// Model routing view: aggregate observed spend per agent+model pairing and
// explain what drives it. This is a heuristic over observed data only — it
// never invents models.
//
// Cost per step is the product of two independent things:
//
//     cost per step = tokens per step × price per million tokens / 1e6
//
// The old rule compared cost per step directly, so a pairing that simply sent
// more context at the same price looked "expensive" and was advised to switch
// models — advice that treated a context problem as a price problem. The row
// is decomposed instead: `avgContextPerStep` and `costPerMillionTokens` are
// reported separately, and each gets its own note, so the advice matches the
// cause. The cost-per-step column stays on screen: it is the real spend.

import type { SessionSummary } from "../entities/trace.ts"
import type { SpendPairRow } from "../entities/metrics.ts"

export type RoutingRow = {
  agent: string
  model: string
  sessions: number
  steps: number
  cost: number
  costPerStep: number
  /** Billed prompt tokens (uncached input + cache reads) across the pairing. */
  tokens: number
  /** Billed prompt tokens per step: the context this pairing sends. */
  avgContextPerStep: number
  /** Dollars per million billed prompt tokens: the price this pairing paid. */
  costPerMillionTokens?: number
  avgFirstTokenMs?: number
  /** Undefined when no session in the group has a settled outcome yet. */
  successRate?: number
  /** Set when the pairing's price per token is high relative to the agent's
   *  cheapest paid tier: the model itself is the expensive part. */
  priceNote?: string
  /** Set when the pairing sends much more context per step than the agent's
   *  median pairing: the spend is driven by context, not by price. */
  contextNote?: string
}

/**
 * Price note threshold: how many times the agent's cheapest *paid* pairing's
 * price per token a row may cost before the row is called expensive on price.
 *
 * 3x is the same multiple the old cost-per-step rule used, so the price test
 * is not loosened relative to what the table already claimed — only the
 * quantity it is applied to changes (price per token instead of price per
 * step). It is a heuristic, not a quality measure or a tier taxonomy.
 */
export const PRICE_NOTE_MULTIPLE = 3

/**
 * Context note threshold: how many times the agent's median tokens-per-step a
 * row may send before the row is called context-driven.
 *
 * 2x, not 3x: the baseline here is a median (a robust central estimate of
 * what this agent normally sends), not a minimum, so a row has to be twice
 * the typical context before the cause is worth naming. The price baseline
 * stays a minimum because a minimum is the best price the agent was actually
 * offered.
 */
export const CONTEXT_NOTE_MULTIPLE = 2

/**
 * The agent and model a session ran with. Legacy session rows carry no agent
 * or model of their own; the newest turn does (SessionSummary.lastAgent /
 * lastModel), so the session's latest turn's agent and model are the pairing
 * we bill it to.
 *
 * This is the session's latest turn, not every turn: a session that switched
 * models mid-run is attributed to the model it ended on. Per-turn attribution
 * (spending split across every agent/model pair the session touched) is the
 * honest long-term fix — it needs the turn stream at grouping time, not just
 * the session roll-up. The metrics-over-time proposal covers it in slice 4.
 */
function resolvePairing(s: SessionSummary): { agent: string; model: string } | undefined {
  const agent = s.lastAgent ?? s.agent ?? "build"
  const model = s.lastModel ?? s.modelID
  // A session with no model at all is not a "unknown model" tier: labelling it
  // one invents a tier and lets its spend dominate the table as a fake
  // cheapest-priced row. Drop it instead.
  if (!model) return undefined
  return { agent, model }
}

export function routingTable(sessions: SessionSummary[]): RoutingRow[] {
  const groups = new Map<string, { agent: string; model: string; list: SessionSummary[] }>()
  for (const s of sessions) {
    const pairing = resolvePairing(s)
    if (!pairing) continue
    const key = `${pairing.agent}|${pairing.model}`
    const group = groups.get(key) ?? { agent: pairing.agent, model: pairing.model, list: [] }
    group.list.push(s)
    groups.set(key, group)
  }

  const rows: RoutingRow[] = []
  for (const group of groups.values()) {
    const { agent, model, list } = group
    const steps = list.reduce((sum, s) => sum + s.steps, 0)
    const cost = list.reduce((sum, s) => sum + s.cost, 0)
    // Billed prompt tokens, aggregated the way listSessions() aggregates
    // input and cached input (see SqliteTraceRepository.listSessions).
    const tokens = list.reduce((sum, s) => sum + s.input + s.cached, 0)
    const withTtft = list.filter((s) => s.avgFirstTokenMs)
    const settled = list.filter((s) => s.outcome === "succeeded" || s.outcome === "failed")
    rows.push({
      agent,
      model,
      sessions: list.length,
      steps,
      cost,
      tokens,
      costPerStep: steps > 0 ? cost / steps : 0,
      avgContextPerStep: steps > 0 ? tokens / steps : 0,
      costPerMillionTokens: tokens > 0 ? (cost / tokens) * 1e6 : undefined,
      avgFirstTokenMs: withTtft.length
        ? withTtft.reduce((sum, s) => sum + (s.avgFirstTokenMs ?? 0), 0) / withTtft.length
        : undefined,
      // No settled outcome anywhere in the group means "still running", not
      // "always failed": the rate is unknown, not zero.
      successRate: settled.length
        ? list.filter((s) => s.outcome === "succeeded").length / settled.length
        : undefined,
    })
  }

  // The two notes, computed per agent: each one names a different cause.
  const byAgent = new Map<string, RoutingRow[]>()
  for (const row of rows) {
    const list = byAgent.get(row.agent) ?? []
    list.push(row)
    byAgent.set(row.agent, list)
  }
  for (const list of byAgent.values()) {
    // Price baseline: the agent's cheapest PAID pairing. A zero-cost (free)
    // tier is never the baseline: a ratio against zero is meaningless, and a
    // free tier is not a route anyone should take advice from.
    const paid = list.filter((r) => (r.costPerMillionTokens ?? 0) > 0)
    const cheapestPaid = paid.length ? Math.min(...paid.map((r) => r.costPerMillionTokens ?? Infinity)) : undefined

    // Context baseline: the agent's median tokens per step. A pairing with no
    // peers has no baseline to be an outlier of.
    const contexts = list.map((r) => r.avgContextPerStep).sort((a, b) => a - b)
    const median = lowerMedianOf(contexts)

    for (const row of list) {
      const perM = row.costPerMillionTokens
      if (perM !== undefined && cheapestPaid !== undefined && perM > PRICE_NOTE_MULTIPLE * cheapestPaid) {
        row.priceNote = `price per token is ${(perM / cheapestPaid).toFixed(1)}x this agent's cheapest paid tier`
      }
      if (median !== undefined && row.avgContextPerStep > CONTEXT_NOTE_MULTIPLE * median) {
        row.contextNote =
          `cost here is driven by context (${Math.round(row.avgContextPerStep)} tokens per step against ` +
          `${Math.round(median)} typical), not by price`
      }
    }
  }

  return rows.sort((a, b) => b.cost - a.cost)
}

/**
 * The lower median of a sorted list: the middle value, or the smaller of the
 * two middle values when the list has an even length.
 *
 * The lower median, not the average of the two middle values: with two
 * pairings the average of the middle values sits exactly between them, so
 * neither can ever be an outlier of it and the rule would be dead for every
 * agent that has observed two models. The lower median is the value at least
 * half the pairings sit below, which is what "typical context for this
 * agent" means.
 */
function lowerMedianOf(sorted: number[]): number | undefined {
  if (!sorted.length) return undefined
  return sorted[(sorted.length - 1) >> 1]
}

/**
 * One row of the per-turn spend series: the spend of every turn that ran on
 * one agent/provider/model pair.
 *
 * This is a different attribution from `RoutingRow`. The routing table bills
 * a whole session to the pair of its *latest* turn, so a session that
 * switched models is charged entirely to the model it ended on. The
 * per-turn series charges each turn to the pair it actually ran on, so the
 * same session can appear on two rows. Neither is a quality measure.
 */
export type PerTurnSpendRow = {
  agent: string
  providerID: string
  modelID: string
  /** The turn cost of every turn on this pair, summed. */
  turnCost: number
  /** How many turns ran on this pair. */
  turnCount: number
  /** How many distinct sessions used this pair. */
  sessions: number
  /** This pair's share of the total turn cost; null when that total is zero. */
  share: number | null
}

/**
 * Per-turn spend grouped by the agent/provider/model pair each turn ran on.
 *
 * `spendByPair()` in `src/domain/rules/metrics.ts` groups one session's
 * turns; this groups the stored pair rows of many sessions. A missing agent
 * is "build" and a missing provider or model is "unknown", the same
 * fallbacks the metric snapshot uses, so the two views name the same pairs.
 */
export function perTurnSpendTable(pairs: SpendPairRow[]): PerTurnSpendRow[] {
  const groups = new Map<string, PerTurnSpendRow & { sessionIDs: Set<string> }>()
  for (const pair of pairs) {
    const key = `${pair.agent}|${pair.providerID}|${pair.modelID}`
    const group = groups.get(key) ?? {
      agent: pair.agent,
      providerID: pair.providerID,
      modelID: pair.modelID,
      turnCost: 0,
      turnCount: 0,
      sessions: 0,
      share: null,
      sessionIDs: new Set<string>(),
    }
    group.turnCost += pair.turnCost
    group.turnCount += pair.turnCount
    group.sessionIDs.add(pair.sessionID)
    groups.set(key, group)
  }
  const rows = [...groups.values()]
  const total = rows.reduce((sum, r) => sum + r.turnCost, 0)
  for (const row of rows) {
    row.sessions = row.sessionIDs.size
    // A zero total means the share is unknown, not zero: a zero would read
    // as "this pair was never used".
    row.share = total > 0 ? row.turnCost / total : null
  }
  return rows
    .map(({ sessionIDs: _sessionIDs, ...row }) => row)
    .sort((a, b) => b.turnCost - a.turnCost)
}
