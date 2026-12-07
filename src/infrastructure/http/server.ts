// HTTP server adapter: serves the embedded UI page and routes requests to
// presentation controllers. Uses node:http so it runs on Bun and Node alike.

import http from "node:http"
import type { Controller, HttpRequest } from "../../presentation/controllers/protocols.ts"
import { uiHtml } from "../../presentation/pages/ui.ts"
import { isUiRoute } from "../../presentation/links.ts"

export type UiServer = {
  port: number
  close(): Promise<void>
}

export async function serveUi(options: {
  port: number
  controllers: Controller[]
  log?: (line: string) => void
  /** Delay between bind attempts while another instance holds the port. */
  retryMs?: number
}): Promise<UiServer | undefined> {
  // Several plugin instances (one per OpenCode project) share a single UI port.
  // The first one to load serves it; when that instance is disposed on a
  // project switch the port frees up, so the survivors must keep retrying or
  // the dashboard stays down while traces keep landing in the shared db.
  const retryMs = options.retryMs ?? 2000
  let current: http.Server | undefined
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let warnedBusy = false

  const attempt = (): Promise<boolean> =>
    new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        void route(options.controllers, req, res)
      })
      const onError = (err: NodeJS.ErrnoException) => {
        server.removeListener("listening", onListening)
        if (err.code === "EADDRINUSE") {
          if (!warnedBusy) {
            warnedBusy = true
            options.log?.(
              `[tokentrail] port ${options.port} busy — retrying until the current tokentrail instance frees it`,
            )
          }
        } else {
          options.log?.(`[tokentrail] UI server failed: ${err.message}`)
        }
        server.close()
        resolve(false)
      }
      const onListening = () => {
        server.removeListener("error", onError)
        current = server
        resolve(true)
      }
      server.once("error", onError)
      server.once("listening", onListening)
      server.listen(options.port, "127.0.0.1")
    })

  const schedule = () => {
    if (closed) return
    timer = setTimeout(async () => {
      const ok = await attempt()
      if (ok) {
        options.log?.(`[tokentrail] UI live at http://localhost:${options.port}`)
        return
      }
      schedule()
    }, retryMs)
    // never keep the host process alive just to retry binding
    timer.unref?.()
  }

  const listening = await attempt()
  if (listening) {
    options.log?.(`[tokentrail] UI live at http://localhost:${options.port}`)
  } else {
    schedule()
  }

  return {
    port: options.port,
    close: async () => {
      closed = true
      if (timer) clearTimeout(timer)
      const server = current
      current = undefined
      if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

async function route(controllers: Controller[], req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  try {
    const url = req.url ?? "/"
    const path = url.split("?")[0] ?? "/"
    const method = (req.method ?? "GET").toUpperCase() as HttpRequest["method"]

    // Every dashboard page is the same document: the page reads the path and
    // shows the session, project or overview it names. Serving it on the deep
    // links is what makes `/session/<id>` shareable.
    if (method === "GET" && isUiRoute(path)) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      res.end(uiHtml())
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
