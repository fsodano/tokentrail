// Cost estimation from stored token counts. OpenCode's server computes a
// step's cost as (input at input price) + (output + reasoning at output
// price) + (cache read/write at cache prices); when its event stream reports
// a cost we keep it verbatim, and this rule prices the steps that arrive
// without one (or traces stored before cost ingestion worked).

import type { ModelPrice } from "../../application/ports/price-provider.ts"
import type { TokenUsage } from "../entities/trace.ts"

/** The prompt size that selects a model's context-price tier. */
export function promptSize(tokens: TokenUsage): number {
  return tokens.input + tokens.cacheRead + tokens.cacheWrite
}

/** USD cost of one turn/compaction/aux usage, all rates USD per token. */
export function estimateCostUsd(tokens: TokenUsage, price: ModelPrice): number {
  return (
    tokens.input * price.input +
    (tokens.output + tokens.reasoning) * price.output +
    tokens.cacheRead * price.cacheRead +
    tokens.cacheWrite * price.cacheWrite
  )
}
