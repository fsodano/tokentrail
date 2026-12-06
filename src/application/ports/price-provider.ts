// Port: model pricing. Infrastructure resolves prices from the runtime
// (OpenCode knows each model's cost tiers); use cases only ask by model ref.

export interface PriceProvider {
  /** USD per uncached input token, or undefined when unknown. */
  inputPricePerToken(providerID: string, modelID: string): Promise<number | undefined>
}
