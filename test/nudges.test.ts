import { describe, expect, test } from "bun:test"
import { createNudgeTracker, SHELL_FAIL_MIN, REREAD_MIN } from "../src/domain/rules/nudges.ts"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SqliteTraceRepository } from "../src/infrastructure/db/sqlite-trace-repository.ts"

function shell(summary: string, status: "success" | "failed", output?: string) {
  return { name: "shell", status, inputSummary: summary, outputText: output }
}

describe("nudge tracker", () => {
  test("nudges exactly once at 3 consecutive shell failures", () => {
    const t = createNudgeTracker()
    expect(t.observe(shell("sh x", "failed", "Exit code: 3")).text).toBeUndefined()
    expect(t.observe(shell("sh x", "failed", "Exit code: 3")).text).toBeUndefined()
    const third = t.observe(shell("sh x", "failed", "Exit code: 3"))
    expect(third.kind).toBe("thrash_shell")
    expect(t.observe(shell("sh x", "failed", "Exit code: 3")).text).toBeUndefined() // no repeat at 4
  })

  test("a success resets the failure run", () => {
    const t = createNudgeTracker()
    t.observe(shell("a", "failed", "Exit code: 1"))
    t.observe(shell("b", "failed", "Exit code: 1"))
    t.observe(shell("c", "success", "ok"))
    expect(t.observe(shell("d", "failed", "Exit code: 1")).text).toBeUndefined()
    expect(t.observe(shell("e", "failed", "Exit code: 1")).text).toBeUndefined()
    expect(t.observe(shell("f", "failed", "Exit code: 1"))?.kind).toBe("thrash_shell")
  })

  test("3 identical commands nudge even when they succeed", () => {
    const t = createNudgeTracker()
    t.observe(shell("pnpm test", "success"))
    t.observe(shell("pnpm test", "success"))
    const third = t.observe(shell("pnpm test", "success"))
    expect(third.kind).toBe("thrash_shell")
    expect(third.text).toContain("pnpm test")
  })

  test("reading the same file 3 times nudges once", () => {
    const t = createNudgeTracker()
    const read = (p: string) => ({ name: "read", status: "success" as const, inputSummary: p })
    expect(t.observe(read("src/a.ts")).text).toBeUndefined()
    expect(t.observe(read("src/a.ts")).text).toBeUndefined()
    const third = t.observe(read("src/a.ts"))
    expect(third.kind).toBe("reread_file")
    expect(t.observe(read("src/a.ts")).text).toBeUndefined()
  })

  test("editing the same file 3 times nudges once", () => {
    const t = createNudgeTracker()
    const edit = (p: string) => ({ name: "edit", status: "success" as const, inputSummary: p })
    t.observe(edit("src/a.ts"))
    t.observe(edit("src/a.ts"))
    expect(t.observe(edit("src/a.ts"))?.kind).toBe("edit_loop")
  })

  test("the edit-loop nudge counts edits per run, not consecutive ones", () => {
    const t = createNudgeTracker()
    const edit = (p: string) => ({ name: "edit", status: "success" as const, inputSummary: p })
    t.observe(edit("src/a.ts"))
    // a different file in between: the edits of src/a.ts are not consecutive
    t.observe(edit("src/b.ts"))
    t.observe(edit("src/a.ts"))
    const third = t.observe(edit("src/a.ts"))
    expect(third.kind).toBe("edit_loop")
    // so the message must not claim the edits were in a row
    expect(third.text).toContain("has been edited 3 times in this run")
    expect(third.text).not.toContain("in a row")
  })

  test("the shell-failure nudge keeps its consecutive-failure claim", () => {
    // consecutiveShellFails really does reset on a success, so "consecutive" holds here
    const t = createNudgeTracker()
    t.observe(shell("a", "failed", "Exit code: 1"))
    t.observe(shell("b", "failed", "Exit code: 1"))
    expect(t.observe(shell("c", "failed", "Exit code: 1"))?.text).toContain("3 consecutive failing shell calls")
  })

  test("a different completed tool breaks the shell-failure run", () => {
    const t = createNudgeTracker()
    t.observe(shell("a", "failed", "Exit code: 1"))
    t.observe(shell("b", "failed", "Exit code: 1"))
    t.observe({ name: "read", status: "success", inputSummary: "f.ts" })
    expect(t.observe(shell("c", "failed", "Exit code: 1")).text).toBeUndefined()
  })

  test("reset clears everything", () => {
    const t = createNudgeTracker()
    t.observe(shell("a", "failed", "Exit code: 1"))
    t.observe(shell("a", "failed", "Exit code: 1"))
    t.reset()
    expect(t.observe(shell("a", "failed", "Exit code: 1")).text).toBeUndefined()
  })

  test("thresholds exported for config", () => {
    expect(SHELL_FAIL_MIN).toBe(3)
    expect(REREAD_MIN).toBe(3)
  })
})

describe("nudge persistence", () => {
  test("record, list, mark removed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tokentrail-nudge-"))
    const repo = await SqliteTraceRepository.open(join(dir, "n.db"))
    await repo.recordNudge({ sessionID: "s1", kind: "thrash_shell", text: "cap output", time: 1000 })
    await repo.recordNudge({ sessionID: "s1", kind: "reread_file", text: "reuse earlier read", time: 2000 })
    let nudges = await repo.listNudges("s1")
    expect(nudges).toHaveLength(2)
    expect(nudges[0]?.removedAt).toBeUndefined()
    await repo.markNudgesRemoved("s1", 3000)
    nudges = await repo.listNudges("s1")
    expect(nudges.every((n) => n.removedAt === 3000)).toBe(true)
    await repo.close()
    rmSync(dir, { recursive: true, force: true })
  })
})
