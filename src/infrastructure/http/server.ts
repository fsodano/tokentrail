// HTTP server adapter: serves the embedded UI page and routes requests to
// presentation controllers. Uses node:http so it runs on Bun and Node alike.

import http from "node:http"
import type { Controller, HttpRequest } from "../../presentation/controllers/protocols.ts"
import { UI_HTML } from "../../presentation/pages/ui.ts"

export type UiServer = {
  port: number
  close(): Promise<void>
}

export async function serveUi(options: {
  port: number
  controllers: Controller[]
  log?: (line: string) => void
}): Promise<UiServer | undefined> {
  const server = http.createServer((req, res) => {
    void route(options.controllers, req, res)
  })

  const listening = await new Promise<boolean>((resolve) => {
    server.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        options.log?.(
          `[tokentrail] port ${options.port} busy — the UI is likely already served by another tokentrail instance at http://localhost:${options.port}`,
        )
      } else {
        options.log?.(`[tokentrail] UI server failed: ${err.message}`)
      }
      resolve(false)
    })
    server.listen(options.port, "127.0.0.1", () => resolve(true))
  })

  if (!listening) {
    server.close()
    return undefined
  }

  options.log?.(`[tokentrail] UI live at http://localhost:${options.port}`)

  return {
    port: options.port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

async function route(controllers: Controller[], req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  try {
    const url = req.url ?? "/"
    const path = url.split("?")[0] ?? "/"
    const method = (req.method ?? "GET").toUpperCase() as HttpRequest["method"]

    if (method === "GET" && path === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      res.end(UI_HTML)
      return
    }
    if (method === "GET" && path === "/api/health") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ ok: true, plugin: "tokentrail" }))
      return
    }

    const body = await readBody(req)
    const request: HttpRequest = { method, path, body }
    for (const controller of controllers) {
      if (controller.matches(request)) {
        const response = await controller.handle(request)
        res.writeHead(response.status, { "content-type": "application/json" })
        res.end(JSON.stringify(response.json))
        return
      }
    }
    res.writeHead(404, { "content-type": "application/json" })
    res.end(JSON.stringify({ error: `no route for ${method} ${path}` }))
  } catch (err) {
    res.writeHead(500, { "content-type": "application/json" })
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
  }
}

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on("data", (c: Buffer) => chunks.push(c))
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8")
      if (!raw) return resolve(undefined)
      try {
        resolve(JSON.parse(raw))
      } catch {
        resolve(undefined)
      }
    })
  })
}
