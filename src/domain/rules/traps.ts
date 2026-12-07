// Recurring token traps: cluster the same expensive habit across sessions.
// Deterministic signature per smell kind — no ML; the cluster key is the
// normalized evidence itself.

import type { TokenSmell } from "../entities/smell.ts"

export type SessionSmells = {
  sessionID: string
  title?: string
  smells: TokenSmell[]
  cost: number
}

export type TrapCluster = {
  kind: TokenSmell["kind"]
  signature: string
  sessions: { sessionID: string; title?: string }[]
  occurrences: number
  /** sum of the distinct sessions' costs in this cluster, each session counted once */
  totalSessionCost: number
  worstExample?: string
}

export function clusterTraps(inputs: SessionSmells[]): TrapCluster[] {
  const byKey = new Map<string, TrapCluster>()
  for (const input of inputs) {
    for (const smell of input.smells) {
      const signature = signatureOf(smell)
      const key = `${smell.kind}|${signature}`
      const cluster = byKey.get(key) ?? {
        kind: smell.kind,
        signature,
        sessions: [],
        occurrences: 0,
        totalSessionCost: 0,
        worstExample: undefined,
      }
      if (!cluster.sessions.some((s) => s.sessionID === input.sessionID)) {
        cluster.sessions.push({ sessionID: input.sessionID, title: input.title })
        cluster.totalSessionCost += input.cost
      }
      cluster.occurrences++
      if (smell.severity === "high" || !cluster.worstExample) cluster.worstExample = smell.title
      byKey.set(key, cluster)
    }
  }
  return [...byKey.values()].sort((a, b) => b.occurrences - a.occurrences || b.sessions.length - a.sessions.length)
}

function signatureOf(smell: TokenSmell): string {
  if (smell.kind === "thrash_loop") {
    const commands = smell.evidence.calls.map((c) => c.inputSummary).filter((s): s is string => !!s)
    return commands.length ? mostCommon(commands).slice(0, 48) : "shell loop"
  }
  if (smell.kind === "context_bomb") {
    const tool = smell.evidence.name
    const summary = smell.evidence.inputSummary?.slice(0, 32)
    return summary ? `${tool}: ${summary}` : tool
  }
  return "cache cliff"
}

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>()
  let best = values[0] ?? ""
  for (const v of values) {
    const n = (counts.get(v) ?? 0) + 1
    counts.set(v, n)
    if (n > (counts.get(best) ?? 0)) best = v
  }
  return best
}
