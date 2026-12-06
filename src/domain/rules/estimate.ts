// Cheap deterministic token estimation for text we only have as bytes/chars.
// ~4 chars/token is the usual English approximation; surfaced everywhere as an
// estimate, never as a billed number.

export function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.ceil(text.length / 4)
}
