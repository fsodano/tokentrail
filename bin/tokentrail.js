#!/usr/bin/env node
// tokentrail — offline viewer for ~/.tokentrail/traces.db.
// The OpenCode plugin serves the full UI at localhost:4319; this command
// reads the same SQLite file when OpenCode is not running (e.g. CI later).

import http from "node:http"
import os from "node:os"
import path from "node:path"

const PORT = Number(process.env.TOKENTRAIL_PORT || 4319)
const DB = process.env.TOKENTRAIL_DB || path.join(os.homedir(), ".tokentrail", "traces.db")

let DatabaseSync
try {
  ;({ DatabaseSync } = await import("node:sqlite"))
} catch (err) {
  console.error(`tokentrail: node:sqlite is unavailable (${err && err.message ? err.message : err})`)
  console.error("tokentrail viewer requires Node >= 22.5.")
  process.exit(1)
}

let db
try {
  db = openDb(DB)
} catch (err) {
  console.error(`tokentrail: cannot open ${DB} — ${err && err.message ? err.message : err}`)
  console.error("Run an opencode session with the tokentrail plugin first.")
  process.exit(1)
}

const server = http.createServer((req, res) => {
  const p = (req.url || "/").split("?")[0]
  try {
    if (p === "/") return send(res, 200, "text/html; charset=utf-8", sessionsHtml())
    const m = p.match(/^\/session\/(.+)$/)
    if (m) return send(res, 200, "text/html; charset=utf-8", sessionHtml(decodeURIComponent(m[1])))
    if (p === "/api/health") return send(res, 200, "application/json", JSON.stringify({ ok: true }))
    send(res, 404, "text/plain", "not found")
  } catch (err) {
    send(res, 500, "text/plain", String(err))
  }
})

function send(res, status, type, body) {
  res.writeHead(status, { "content-type": type })
  res.end(body)
}

function openDb(file) {
  const db = new DatabaseSync(file)
  return {
    sessions() {
      return db
        .prepare(
          `SELECT s.session_id, s.parent_id, s.title, s.agent, s.outcome, s.time_updated,
             (SELECT COUNT(*) FROM turns t WHERE t.session_id = s.session_id) AS steps,
             COALESCE((SELECT SUM(cost) FROM turns t WHERE t.session_id = s.session_id), 0) AS cost
           FROM sessions s ORDER BY s.time_updated DESC LIMIT 200`,
        )
        .all()
    },
    trace(id) {
      const session = db.prepare(`SELECT * FROM sessions WHERE session_id = ?`).get(id)
      if (!session) return undefined
      const turns = db.prepare(`SELECT * FROM turns WHERE session_id = ? ORDER BY seq`).all(id)
      const tools = db.prepare(`SELECT * FROM tool_calls WHERE session_id = ? ORDER BY rowid`).all(id)
      return { session, turns, tools }
    },
  }
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
}
const money = (n) => "$" + Number(n || 0).toFixed(4)

function page(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  body{background:#0b0f14;color:#d7e0ea;font:14px/1.5 -apple-system,sans-serif;margin:0;padding:24px}
  a{color:#22d3ee;text-decoration:none}h1{font-size:16px}h2{font-size:13px;color:#8b98a7;text-transform:uppercase;letter-spacing:.8px}
  table{border-collapse:collapse;width:100%;font-family:ui-monospace,monospace;font-size:12px}
  td,th{padding:5px 8px;border-bottom:1px solid #1f2731;text-align:left;white-space:nowrap}
  .m{color:#8b98a7}</style></head><body>${body}</body></html>`
}

function sessionsHtml() {
  const rows = db
    .sessions()
    .map(
      (s) =>
        `<tr><td>${s.parent_id ? "&nbsp;&nbsp;↳ " : ""}<a href="/session/${encodeURIComponent(s.session_id)}">${esc(s.title || s.session_id.slice(0, 20))}</a></td>` +
        `<td>${esc(s.agent || "")}</td><td>${s.steps}</td><td>${money(s.cost)}</td><td class="m">${esc(s.outcome || "")}</td></tr>`,
    )
    .join("")
  return page("TokenTrail", `<h1>▲ TokenTrail</h1><h2>traced sessions</h2><table><tr><th>session</th><th>agent</th><th>steps</th><th>cost</th><th>outcome</th></tr>${rows}</table>`)
}

function sessionHtml(id) {
  const t = db.trace(id)
  if (!t) return page("TokenTrail", "<h1>no such session</h1>")
  const rows = t.turns
    .map(
      (turn) =>
        `<tr><td>${esc(turn.message_id.slice(0, 14))}…</td><td>${esc(turn.model_id || "")}</td>` +
        `<td>${turn.input_tokens + turn.cached_tokens}</td><td>${turn.output_tokens}</td><td>${turn.reasoning_tokens}</td>` +
        `<td>${money(turn.cost)}</td><td>${esc(turn.finish || "")}</td></tr>`,
    )
    .join("")
  const tools = t.tools
    .map((c) => `<tr><td>${esc(c.name)}</td><td class="m">${esc((c.input_summary || "").slice(0, 80))}</td><td>${esc(c.status)}</td></tr>`)
    .join("")
  return page(
    t.session.title || id,
    `<h1>${esc(t.session.title || id)}</h1><h2>steps</h2><table><tr><th>message</th><th>model</th><th>in</th><th>out</th><th>reason</th><th>cost</th><th>finish</th></tr>${rows}</table>` +
      `<h2>tool calls</h2><table><tr><th>tool</th><th>input</th><th>status</th></tr>${tools}</table>`,
  )
}

server.listen(PORT, "127.0.0.1", () => {
  console.log(`tokentrail viewer · db ${DB} · http://localhost:${PORT}`)
})
