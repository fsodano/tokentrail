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

/**
 * Paths whose POST body must be JSON and must not come from a foreign page.
 *
 * The dashboard is served on localhost, so any page in the browser can reach
 * it. A marker moves a before/after boundary; the patch endpoint sends
 * instructions into a live session. Both need the same guard.
 */
const JSON_POST_PATHS = new Set(["/api/metrics/markers", "/api/patch"])

/**
 * Is this origin this machine's own dashboard?
 *
 * The dashboard is served on one host and port, and the browser sends both:
 * the page's own requests carry an `Origin` of `scheme://host:port` and a
 * `Host` header of `host:port`, where the host and port are the ones the
 * page was reached at. Comparing those two admits the dashboard's own
 * requests, whether the page was opened at `127.0.0.1:4319` or
 * `localhost:4319`, and refuses a page served from any other local port:
 * `http://localhost:9999` is a different origin, and a foreign page there
 * must not be able to move a marker or send a patch into a live session.
 */
function isOwnOrigin(origin: string, host: string | undefined): boolean {
  if (!host) return false
  try {
    const url = new URL(origin)
    // `host` keeps the port when there is one; `hostname` drops it. Both
    // sides are lowercased because a hostname is case-insensitive.
    return url.host.toLowerCase() === host.toLowerCase()
  } catch {
    return false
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

    // Guard the body-carrying posts before reading the body: a foreign page
    // must not be able to write a marker or send a patch.
    if (method === "POST" && JSON_POST_PATHS.has(path)) {
      const contentType = req.headers["content-type"] ?? ""
      if (!contentType.toLowerCase().startsWith("application/json")) {
        res.writeHead(415, { "content-type": "application/json" })
        res.end(JSON.stringify({ error: "content-type must be application/json" }))
        return
      }
      const origin = req.headers.origin
      if (origin && !isOwnOrigin(origin, req.headers.host)) {
        res.writeHead(403, { "content-type": "application/json" })
        res.end(JSON.stringify({ error: `foreign origin: ${origin}` }))
        return
      }
    }

    const body = await readBody(req)
    const request: HttpRequest = { method, path, body, query: queryOf(url) }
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

/** The query string of a request URL, parsed. */
function queryOf(url: string): URLSearchParams {
  const query = url.includes("?") ? (url.slice(url.indexOf("?") + 1) ?? "") : ""
  return new URLSearchParams(query)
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
