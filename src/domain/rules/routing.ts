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
  /** set when this pairing costs > 2x the agent's median cost/step */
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

  // flag: > 2x median cost/step within the same agent, with enough samples
  const byAgent = new Map<string, RoutingRow[]>()
  for (const row of rows) {
    const list = byAgent.get(row.agent) ?? []
    list.push(row)
    byAgent.set(row.agent, list)
  }
  for (const list of byAgent.values()) {
    if (list.length < 2) continue
    const median = medianOf(list.map((r) => r.costPerStep))
    for (const row of list) {
      if (median > 0 && row.costPerStep > 2 * median && row.sessions >= 2) {
        row.flag = `cost/step $${row.costPerStep.toFixed(4)} is ${(row.costPerStep / median).toFixed(1)}x this agent's median — consider a cheaper tier for routine work`
      }
    }
  }

  return rows.sort((a, b) => b.cost - a.cost)
}

function medianOf(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const lower = sorted[mid - 1]
  const upper = sorted[mid]
  if (sorted.length % 2) return upper ?? 0
  return ((lower ?? 0) + (upper ?? 0)) / 2
}
