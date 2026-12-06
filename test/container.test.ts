import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildContainer, type RuntimeContext } from "../src/composition/container.ts"

const dir = mkdtempSync(join(tmpdir(), "tokentrail-ctr-"))
const PORT = 46119

function fakeCtx(dbPath: string): RuntimeContext {
  return {
    app: { version: "test" },
    options: { port: PORT, dbPath },
    location: { directory: dir },
    event: {
      subscribe: function (): AsyncIterable<unknown> {
        return {
          [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }),
        } as AsyncIterable<unknown>
      },
    },
    model: { list: async () => [] },
    vcs: { status: async () => [] },
    session: {
      prompt: async () => undefined,
      context: async () => [],
      instructions: {
        entry: {
          put: async () => undefined,
          remove: async () => undefined,
        },
      },
    },
    command: { transform: async () => undefined },
  }
}

describe("container lifecycle", () => {
  test("a disposed instance frees the UI port for the next instance (reload safety)", async () => {
    const first = await buildContainer(fakeCtx(join(dir, "a.db")))
    expect(first.ui?.port).toBe(PORT)

    // a second instance on the same port must not steal it
    const second = await buildContainer(fakeCtx(join(dir, "b.db")))
    expect(second.ui).toBeUndefined()

    // dispose the first: port must become available again (plugin reload path)
    await first.dispose()
    const third = await buildContainer(fakeCtx(join(dir, "c.db")))
    expect(third.ui?.port).toBe(PORT)
    await third.dispose()
    await second.dispose()
  })
})

process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
