// TokenTrail — OpenCode V2 server plugin entry.
//
//   { "plugins": ["tokentrail"] }   in opencode.json(c)
//
// Traces land in ~/.tokentrail/traces.db; the UI is served at
// http://localhost:4319; /tokentrail-fix turns a session's top Token Smell
// into a 3-line AGENTS.md patch.

import { Plugin } from "@opencode/plugin"
import { buildContainer, type RuntimeContext } from "./composition/container.ts"

export default Plugin.define({
  id: "tokentrail",
  async setup(ctx) {
    const container = await buildContainer(ctx as unknown as RuntimeContext)
    console.error(
      `[tokentrail] loaded · traces ${container.dbPath} · UI ${container.ui ? `http://localhost:${container.ui.port}` : "already served elsewhere"}`,
    )
    return () => container.dispose()
  },
})
