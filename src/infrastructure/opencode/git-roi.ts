// Git ROI seed: snapshot the working-tree status at the end of a run (idle
// and the execution.* end events), so session spend can later be judged per
// outcome (waste-per-outcome).
// Only sessions in this plugin instance's own directory are snapshotted —
// the vcs domain is location-scoped.

import type { TraceRepository } from "../../application/ports/trace-repository.ts"

type AnyEvent = { type: string; created: number; location?: { directory?: string }; data: Record<string, unknown> }

export class GitRoiEngine {
  private readonly repo: TraceRepository
  private readonly vcsStatus: () => Promise<unknown>
  private readonly ownDirectory?: string

  constructor(repo: TraceRepository, vcsStatus: () => Promise<unknown>, ownDirectory?: string) {
    this.repo = repo
    this.vcsStatus = vcsStatus
    this.ownDirectory = ownDirectory
  }

  async handle(event: AnyEvent): Promise<void> {
    const endOfRun =
      event.type === "session.idle" ||
      event.type === "session.execution.succeeded" ||
      event.type === "session.execution.failed" ||
      event.type === "session.execution.interrupted"
    if (!endOfRun) return
    try {
      const sessionID = str(event.data.sessionID)
      if (!sessionID) return
      const eventDir = event.location?.directory
      if (this.ownDirectory && eventDir && eventDir !== this.ownDirectory) return

      const raw = await this.vcsStatus()
      const files = normalizeFiles(raw)
      await this.repo.recordVcsSnapshot({ sessionID, time: num(event.created), fileCount: files.length, files })
    } catch (err) {
      console.error("[tokentrail] vcs snapshot failed:", err instanceof Error ? err.message : err)
    }
  }
}

function str(v: unknown): string | undefined {
  return v == null ? undefined : String(v)
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0
}

/** Accepts the shapes vcs status returns across runtimes: [{path|file|name, status...}] */
function normalizeFiles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const names: string[] = []
  for (const entry of raw) {
    if (typeof entry === "string") {
      names.push(entry)
      continue
    }
    if (typeof entry === "object" && entry !== null) {
      const e = entry as { path?: unknown; file?: unknown; name?: unknown }
      const name = str(e.path) ?? str(e.file) ?? str(e.name)
      if (name) names.push(name)
    }
  }
  return [...new Set(names)]
}
