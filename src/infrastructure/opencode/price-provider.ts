// PriceProvider backed by OpenCode's model registry (ctx.model.list()), which
// knows each model's cost tiers. Cached; unknown models fall back undefined.

import type { PriceProvider } from "../../application/ports/price-provider.ts"

type ModelInfo = { providerID: string; id: string; cost?: { input?: number | { [tier: string]: number } } }

export class OpencodePriceProvider implements PriceProvider {
  private cache = new Map<string, number>()
  private loaded = false
  private readonly modelList: () => Promise<unknown>

  constructor(modelList: () => Promise<unknown>) {
    this.modelList = modelList
  }

  async inputPricePerToken(providerID: string, modelID: string): Promise<number | undefined> {
    const key = `${providerID}/${modelID}`
    if (!this.loaded) await this.load()
    return this.cache.get(key)
  }

  private async load(): Promise<void> {
    this.loaded = true
    try {
      const models = (await this.modelList()) as ModelInfo[]
      if (!Array.isArray(models)) return
      for (const model of models) {
        if (!model?.providerID || !model?.id) continue
        const price = inputPrice(model.cost)
        if (price !== undefined) this.cache.set(`${model.providerID}/${model.id}`, price)
      }
    } catch {
      // registry unavailable: leave prices unknown
    }
  }
}

function inputPrice(cost: ModelInfo["cost"]): number | undefined {
  if (!cost) return undefined
  const input = cost.input
  if (typeof input === "number") return perToken(input)
  if (input && typeof input === "object") {
    // tiered pricing: take the cheapest tier as the estimate for cached-aware input
    const values = Object.values(input).filter((v): v is number => typeof v === "number")
    if (values.length) return perToken(Math.max(...values))
  }
  return undefined
}

function perToken(perMillion: number): number {
  // models.dev prices are USD per 1M tokens
  return perMillion / 1_000_000
}
