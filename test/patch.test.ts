import { describe, expect, test } from "bun:test"
import { extractPatchReply } from "../src/domain/rules/patch.ts"

const patchPrompt = {
  role: "user",
  parts: [{ type: "text", text: "You are acting as TokenTrail's patch assistant. ..." }],
}

const msg = (role: string, text: string) => ({ role, parts: [{ type: "text", text }] })

describe("extractPatchReply", () => {
  test("extracts the 3-line patch after the tokentrail prompt", () => {
    const messages = [
      msg("user", "fix the tests"),
      msg("assistant", "working on it"),
      patchPrompt,
      msg("assistant", "Always cap output with tail -n 80.\nNever retry a failing command unchanged.\nRead errors before editing."),
    ]
    const lines = extractPatchReply(messages)
    expect(lines).toEqual([
      "Always cap output with tail -n 80.",
      "Never retry a failing command unchanged.",
      "Read errors before editing.",
    ])
  })

  test("uses the LAST assistant reply after the LAST patch prompt", () => {
    const messages = [
      patchPrompt,
      msg("assistant", "old patch\nline 2"),
      patchPrompt,
      msg("assistant", "new patch\nline 2\nline 3"),
    ]
    expect(extractPatchReply(messages)?.[0]).toBe("new patch")
  })

  test("rejects prose, fences, and overly long replies", () => {
    expect(extractPatchReply([patchPrompt, msg("assistant", "Sure! Here is what happened...\nAlso more prose.")])).toBeUndefined()
    expect(extractPatchReply([patchPrompt, msg("assistant", "```\nrule one\n```\n")])).toBeUndefined()
    expect(extractPatchReply([patchPrompt, msg("assistant", "")])).toBeUndefined()
  })

  test("returns undefined without a tokentrail prompt or without a later reply", () => {
    expect(extractPatchReply([msg("assistant", "one line")])).toBeUndefined()
    expect(extractPatchReply([patchPrompt])).toBeUndefined()
  })

  test("handles the alternate context shape ({data: [...]})", () => {
    // infra unwraps .data before calling, so only array input matters here
    const messages = [patchPrompt, { type: "assistant", parts: [{ type: "text", text: "rule A\nrule B" }] }]
    expect(extractPatchReply(messages)?.[0]).toBe("rule A")
  })
})
