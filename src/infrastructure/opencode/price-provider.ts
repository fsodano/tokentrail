// PriceProvider backed by OpenCode's model registry (ctx.model.list()), with a
// one-shot models.dev fetch as fallback for models the registry does not price
// (e.g. gateway providers). Cached; unknown models fall back undefined.
//
// V2 registry cost shape: an array of context tiers, USD per 1M tokens —
//   [{ tier?: { type: "context", size: number }, input, output,
//      cache: { read, write } }]
// Tier selection follows OpenCode's server: for a prompt size, the context
// tier with the largest size the prompt has passed; otherwise the tierless
// base entry.

import type { ModelPrice, PriceProvider } from "../../application/ports/price-provider.ts"

type CostTier = {
  tier?: { type?: string; size?: number }
  input?: number
  output?: number
  cache?: { read?: number; write?: number }
}

type ModelInfo = { providerID?: string; id?: string; cost?: unknown }

/** models.dev registry: { [providerID]: { models: { [modelID]: { cost } } } } */
type ModelsDevEntry = { models?: Record<string, { cost?: { input?: number; output?: number; cache_read?: number; cache_write?: number } }> }

export class OpencodePriceProvider implements PriceProvider {
  private registry = new Map<string, CostTier[]>()
  private fallback = new Map<string, ModelPrice>()
  private loaded = false
  private fallbackTried = false
  private readonly modelList: () => Promise<unknown>

  constructor(modelList: () => Promise<unknown>) {
    this.modelList = modelList
  }

  async inputPricePerToken(providerID: string, modelID: string): Promise<number | undefined> {
    return (await this.priceFor(providerID, modelID))?.input
  }

  async priceFor(providerID: string, modelID: string, promptTokens?: number): Promise<ModelPrice | undefined> {
    const key = `${providerID}/${modelID}`
    if (!this.loaded) await this.load()
    const tiers = this.registry.get(key)
    const base = pickTier(tiers, promptTokens)
    if (base) return base
    if (!this.fallbackTried) await this.loadFallback()
    return this.fallback.get(key)
  }

  private async load(): Promise<void> {
    this.loaded = true
    try {
      const models = (await this.modelList()) as ModelInfo[]
      if (!Array.isArray(models)) return
      for (const model of models) {
        if (!model?.providerID || !model?.id) continue
        const tiers = costTiers(model.cost)
        if (tiers.length) this.registry.set(`${model.providerID}/${model.id}`, tiers)
      }
    } catch {
      // registry unavailable: leave prices unknown
    }
  }

  /** One-shot best-effort fetch of public per-million pricing, USD per 1M. */
  private async loadFallback(): Promise<void> {
    this.fallbackTried = true
    try {
      const res = await fetch("https://models.dev/api.json", { signal: AbortSignal.timeout(5_000) })
      if (!res.ok) return
      const data = (await res.json()) as Record<string, ModelsDevEntry>
      for (const [providerID, provider] of Object.entries(data ?? {})) {
        for (const [modelID, model] of Object.entries(provider?.models ?? {})) {
          const c = model?.cost
          if (!c || typeof c.input !== "number" || typeof c.output !== "number") continue
          this.fallback.set(`${providerID}/${modelID}`, {
            input: c.input / 1_000_000,
            output: c.output / 1_000_000,
            cacheRead: (c.cache_read ?? 0) / 1_000_000,
            cacheWrite: (c.cache_write ?? 0) / 1_000_000,
          })
        }
      }
    } catch {
      // offline or unreachable: prices stay unknown
    }
  }
}

/** Registry cost -> per-token tiers. Accepts the V2 tier array and, for
 * robustness, the flat models.dev-style object. */
function costTiers(cost: unknown): CostTier[] {
  if (Array.isArray(cost)) {
    return cost.filter((t): t is CostTier => typeof t?.input === "number" && typeof t?.output === "number")
  }
  if (cost && typeof cost === "object") {
    const c = cost as { input?: unknown; output?: unknown; cache_read?: unknown; cache_write?: unknown }
    if (typeof c.input === "number" && typeof c.output === "number") {
      return [
        {
          input: c.input,
          output: c.output,
          cache: {
            read: typeof c.cache_read === "number" ? c.cache_read : 0,
            write: typeof c.cache_write === "number" ? c.cache_write : 0,
          },
        },
      ]
    }
  }
  return []
}

function pickTier(tiers: CostTier[] | undefined, promptTokens?: number): ModelPrice | undefined {
  if (!tiers?.length) return undefined
  let chosen: CostTier | undefined
  if (promptTokens !== undefined) {
    chosen = tiers
      .filter((t) => t.tier?.type === "context" && typeof t.tier.size === "number" && promptTokens > t.tier.size)
      .sort((a, b) => (b.tier?.size ?? 0) - (a.tier?.size ?? 0))[0]
  }
  chosen ??= tiers.find((t) => t.tier === undefined)
  if (!chosen || typeof chosen.input !== "number" || typeof chosen.output !== "number") return undefined
  const cache = chosen.cache ?? {}
  return {
    input: chosen.input / 1_000_000,
    output: chosen.output / 1_000_000,
    cacheRead: (cache.read ?? 0) / 1_000_000,
    cacheWrite: (cache.write ?? 0) / 1_000_000,
  }
}
