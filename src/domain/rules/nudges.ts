// Closed-loop nudges: the pure decision engine. It observes completed tool
// calls live and decides whether the agent needs a mid-session nudge
// (injected as a session instruction entry at the next step boundary).

export type ToolObservation = {
  name: string
  status: "called" | "success" | "failed"
  inputSummary?: string
  outputText?: string
}

export type NudgeKind = "thrash_shell" | "reread_file" | "edit_loop"

export type NudgeDecision = { kind?: NudgeKind; text?: string }

export const SHELL_FAIL_MIN = 3
export const COMMAND_REPEAT_MIN = 3
export const REREAD_MIN = 3

const SHELL_TOOLS = ["bash", "shell", "terminal"]
const EDIT_TOOLS = ["edit", "write"]

export type NudgeTracker = {
  observe(observation: ToolObservation): NudgeDecision
  reset(): void
}

export function createNudgeTracker(): NudgeTracker {
  let consecutiveShellFails = 0
  const commandCounts = new Map<string, number>()
  const fileReads = new Map<string, number>()
  const fileEdits = new Map<string, number>()
  let lastText: string | undefined

  const isShell = (name: string) => SHELL_TOOLS.includes(name.toLowerCase())
  const isEdit = (name: string) => EDIT_TOOLS.includes(name.toLowerCase())
  const isFailure = (o: ToolObservation) =>
    o.status === "failed" || /exit (code: )?[1-9]|Exit code: [1-9]/i.test(o.outputText ?? "")
  const norm = (s?: string) => (s ? s.replace(/\s+/g, " ").trim().slice(0, 80) : undefined)

  return {
    observe(o: ToolObservation): NudgeDecision {
      let decision: NudgeDecision = {}

      // any completed non-shell tool call breaks a shell-failure run
      if (!isShell(o.name) && o.status !== "called") consecutiveShellFails = 0

      if (isShell(o.name)) {
        if (isFailure(o)) {
          consecutiveShellFails++
          if (consecutiveShellFails === SHELL_FAIL_MIN) {
            decision = {
              kind: "thrash_shell",
              text: `TokenTrail: ${consecutiveShellFails} consecutive failing shell calls. Read the error and change the command instead of retrying; cap noisy output with | tail -n 80.`,
            }
          }
        } else if (o.status === "success" && !isFailure(o)) {
          consecutiveShellFails = 0
        }
        const key = norm(o.inputSummary)
        if (key) {
          const n = (commandCounts.get(key) ?? 0) + 1
          commandCounts.set(key, n)
          if (n === COMMAND_REPEAT_MIN) {
            decision = {
              kind: "thrash_shell",
              text: `TokenTrail: "${key}" has now run ${n} times. Same input, same result — change approach or make the command quieter before the next attempt.`,
            }
          }
        }
      } else if (isEdit(o.name)) {
        const key = norm(o.inputSummary)
        if (key) {
          const n = (fileEdits.get(key) ?? 0) + 1
          fileEdits.set(key, n)
          if (n === REREAD_MIN) {
            decision = {
              kind: "edit_loop",
              text: `TokenTrail: ${key} has been edited ${n} times in this run. Break the edit-check cycle: run the tests once and fix from the full output.`,
            }
          }
        }
      } else if (o.name.toLowerCase() === "read") {
        const key = norm(o.inputSummary)
        if (key) {
          const n = (fileReads.get(key) ?? 0) + 1
          fileReads.set(key, n)
          if (n === REREAD_MIN) {
            decision = {
              kind: "reread_file",
              text: `TokenTrail: ${key} has been read ${n} times. Reuse the earlier result instead of re-reading unchanged files.`,
            }
          }
        }
      } else if (o.status !== "called") {
        // any other completed tool call breaks a shell-failure run
        consecutiveShellFails = 0
      }

      if (!decision.text || decision.text === lastText) return {}
      lastText = decision.text
      return decision
    },

    reset() {
      consecutiveShellFails = 0
      commandCounts.clear()
      fileReads.clear()
      fileEdits.clear()
      lastText = undefined
    },
  }
}
