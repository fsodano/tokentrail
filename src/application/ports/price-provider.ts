// Port: model pricing. Infrastructure resolves prices from the runtime
// (OpenCode knows each model's cost tiers) or a public registry fallback;
// use cases and ingestion only ask by model ref.

/** Per-token prices in USD. All four rates come from the model's pricing
 * entry; cacheWrite may be 0 when the provider does not bill cache writes. */
export type ModelPrice = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface PriceProvider {
  /**
   * Full per-token pricing for a model, or undefined when unknown.
   * `promptTokens` (uncached + cached prompt size) selects the model's
   * context tier when pricing is tiered; omitted picks the base tier.
   */
  priceFor(providerID: string, modelID: string, promptTokens?: number): Promise<ModelPrice | undefined>
  /** USD per uncached input token, or undefined when unknown. */
  inputPricePerToken(providerID: string, modelID: string): Promise<number | undefined>
}
