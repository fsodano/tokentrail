// Model routing view: aggregate observed spend per agent+model pairing and
// flag conservative, deterministic candidates for a cheaper tier. This is a
// heuristic over observed data only — it never invents models.

import type { SessionSummary } from "../entities/trace.ts"

export type RoutingRow = {
  agent: string
  model: string
  sessions: number
  steps: number
  cost: number
  costPerStep: number
  avgFirstTokenMs?: number
  successRate: number
  /** set when this pairing's cost/step is > 3x the agent's cheapest observed pairing's cost/step (> 0) and the pairing has >= 2 sessions */
  flag?: string
}

export function routingTable(sessions: SessionSummary[]): RoutingRow[] {
  const groups = new Map<string, SessionSummary[]>()
  for (const s of sessions) {
    const key = `${s.agent ?? "build"}|${s.modelID ?? "unknown"}`
    const list = groups.get(key) ?? []
    list.push(s)
    groups.set(key, list)
  }

  const rows: RoutingRow[] = []
  for (const [key, list] of groups) {
    const [agent, model] = key.split("|")
    const steps = list.reduce((sum, s) => sum + s.steps, 0)
    const cost = list.reduce((sum, s) => sum + s.cost, 0)
    const withTtft = list.filter((s) => s.avgFirstTokenMs)
    const settled = list.filter((s) => s.outcome === "succeeded" || s.outcome === "failed")
    rows.push({
      agent: agent ?? "build",
      model: model ?? "unknown",
      sessions: list.length,
      steps,
      cost,
      costPerStep: steps > 0 ? cost / steps : 0,
      avgFirstTokenMs: withTtft.length
        ? withTtft.reduce((sum, s) => sum + (s.avgFirstTokenMs ?? 0), 0) / withTtft.length
        : undefined,
      successRate: settled.length
        ? list.filter((s) => s.outcome === "succeeded").length / settled.length
        : 0,
    })
  }

  // flag: > 3x the cheapest observed pairing within the same agent, enough samples.
  // (A median rule can never fire when only two pairings exist, since the median
  // sits halfway between them.)
  const byAgent = new Map<string, RoutingRow[]>()
  for (const row of rows) {
    const list = byAgent.get(row.agent) ?? []
    list.push(row)
    byAgent.set(row.agent, list)
  }
  for (const list of byAgent.values()) {
    const cheapest = Math.min(...list.map((r) => r.costPerStep).filter((c) => c > 0))
    if (!Number.isFinite(cheapest) || cheapest <= 0) continue
    for (const row of list) {
      if (row.costPerStep > 3 * cheapest && row.sessions >= 2) {
        row.flag = `cost/step $${row.costPerStep.toFixed(4)} is ${(row.costPerStep / cheapest).toFixed(1)}x this agent's cheapest observed tier — consider routing routine work to the cheaper tier`
      }
    }
  }

  return rows.sort((a, b) => b.cost - a.cost)
}

