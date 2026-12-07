import { describe, expect, test } from "bun:test"
import { NudgeEngine } from "../src/infrastructure/opencode/nudges.ts"
import { GitRoiEngine } from "../src/infrastructure/opencode/git-roi.ts"
import type { TraceRepository } from "../src/application/ports/trace-repository.ts"
import { emptyTokens } from "../src/domain/entities/trace.ts"

function repoStub() {
  const nudges: { kind: string; text: string; removedAt?: number }[] = []
  const snapshots: { sessionID: string; fileCount: number }[] = []
  const repo: TraceRepository = {
    listSessions: async () => [],
    getTrace: async () => undefined,
    getSession: async () => undefined,
    getTurn: async () => undefined,
    turnsMissingCost: async () => [],
    turnsMissingCostPage: async () => [],
    updateTurnCost: async () => undefined,
    upsertSession: async () => undefined,
    setSessionDirectory: async () => undefined,
    upsertTurn: async () => undefined,
    recordFirstToken: async () => undefined,
    upsertToolCall: async () => undefined,
    upsertCompaction: async () => undefined,
    upsertAuxUsage: async () => undefined,
    recordRun: async () => undefined,
    recordRevert: async () => undefined,
    recordPrompt: async () => undefined,
    upsertMutation: async () => undefined,
    recordNudge: async (row) => {
      nudges.push({ kind: row.kind, text: row.text })
    },
    markNudgesRemoved: async (_sessionID, at) => {
      for (const n of nudges) n.removedAt = at
    },    listNudges: async () => nudges.map((n) => ({ time: 0, kind: n.kind, text: n.text, removedAt: n.removedAt })),
    recordVcsSnapshot: async (row) => {
      snapshots.push({ sessionID: row.sessionID, fileCount: row.fileCount })
    },
    latestVcsSnapshot: async () => undefined,
    listKnownDirectories: async () => [],
    listSessionPage: async () => [],
    listRuns: async () => [],
    getMetricSnapshot: async () => undefined,
    listMetricSnapshots: async () => [],
    listTrapSignatures: async () => [],
    listSpendPairs: async () => [],
    listSpendPairsForSessions: async () => [],
    listRuleMarkers: async () => [],
    getRuleMarker: async () => undefined,
    saveMetricSnapshot: async () => undefined,
    saveRuleMarker: async () => undefined,
    close: async () => undefined,
  }
  return { repo, nudges, snapshots }
}

const DIR = "/work/e2e"

describe("NudgeEngine wiring", () => {
  test("thrash reaches the instruction entry and execution.succeeded settles it", async () => {
    const { repo, nudges } = repoStub()
    const calls: string[] = []
    const engine = new NudgeEngine(repo, {
      put: async (i) => {
        calls.push(`put ${i.key}`)
      },
      remove: async (i) => {
        calls.push(`remove ${i.key}`)
      },
    })
    const sid = "s1"
    await engine.handle({ type: "session.execution.started", created: 1, data: { sessionID: sid } })
    const shell = (toolID: string) => [
      { type: "session.tool.input.started", created: 2, data: { sessionID: sid, id: toolID, name: "shell" } },
      { type: "session.tool.called", created: 3, data: { sessionID: sid, assistantMessageID: "m", id: toolID, input: { command: "sh failing.sh" } } },
      { type: "session.tool.failed", created: 4, data: { sessionID: sid, assistantMessageID: "m", id: toolID, error: { message: "exit 3" } } },
    ]
    for (const [i, id] of ["t1", "t2", "t3"].entries()) {
      for (const ev of shell(id)) await engine.handle({ ...ev, created: ev.created + i * 10 })
    }
    expect(nudges).toHaveLength(1)
    expect(nudges[0]?.kind).toBe("thrash_shell")
    expect(calls).toContain("put tokentrail-nudge")
    await engine.handle({ type: "session.execution.succeeded", created: 100, data: { sessionID: sid } })
    expect(calls).toContain("remove tokentrail-nudge")
    expect(nudges[0]?.removedAt).toBe(100)
  })
})

describe("GitRoiEngine wiring", () => {
  test("execution.succeeded snapshots vcs for own location only", async () => {
    const { repo, snapshots } = repoStub()
    const engine = new GitRoiEngine(repo, async () => [{ path: "src/a.ts" }, { file: "b.md" }], DIR)
    await engine.handle({
      type: "session.execution.succeeded",
      created: 5,
      location: { directory: DIR },
      data: { sessionID: "s1" },
    })
    await engine.handle({
      type: "session.execution.succeeded",
      created: 6,
      location: { directory: "/other/project" },
      data: { sessionID: "s2" },
    })
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]?.sessionID).toBe("s1")
    await engine.handle({ type: "session.step.started", created: 7, location: { directory: DIR }, data: { sessionID: "s1" } })
    expect(snapshots).toHaveLength(1) // non-end events ignored
  })
})
