// The localhost:4319 page. Single dark view, no dependencies, no build step:
// vanilla JS + fetch against the plugin's JSON API. Kept as one string so the
// plugin can serve it straight from memory.

export const UI_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TokenTrail</title>
<style>
  :root {
    --bg: #0b0f14; --panel: #11161d; --panel2: #151c25; --border: #1f2731;
    --text: #d7e0ea; --muted: #8b98a7; --accent: #22d3ee; --red: #f87171;
    --amber: #fbbf24; --green: #34d399; --mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text);
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  a { color: var(--accent); text-decoration: none; }
  header { display: flex; align-items: center; gap: 16px; padding: 10px 16px;
    border-bottom: 1px solid var(--border); background: var(--panel); position: sticky; top: 0; z-index: 5; }
  header h1 { font-size: 15px; margin: 0; letter-spacing: .5px; }
  header .meta { color: var(--muted); font-family: var(--mono); font-size: 11px; }
  header .spacer { flex: 1; }
  button.ghost { background: none; border: 1px solid var(--border); color: var(--muted);
    border-radius: 6px; padding: 3px 10px; cursor: pointer; font-size: 12px; }
  button.ghost:hover { color: var(--text); border-color: var(--accent); }
  #app { display: grid; grid-template-columns: 300px 1fr; height: calc(100vh - 44px); }
  #sidebar { border-right: 1px solid var(--border); overflow-y: auto; padding: 8px; }
  .srow { padding: 8px 10px; border-radius: 8px; cursor: pointer; margin-bottom: 2px; }
  .srow:hover { background: var(--panel2); }
  .srow.active { background: var(--panel2); outline: 1px solid var(--border); }
  .srow .t { font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .srow .d { color: var(--muted); font-family: var(--mono); font-size: 11px; margin-top: 2px; }
  .srow.child { margin-left: 18px; border-left: 2px solid var(--border); padding-left: 12px; }
  #main { overflow-y: auto; padding: 16px 22px 60px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-bottom: 16px; }
  .stat { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; }
  .stat .l { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .6px; }
  .stat .v { font-family: var(--mono); font-size: 17px; margin-top: 3px; }
  .stat.warn .v { color: var(--red); }
  h2 { font-size: 13px; color: var(--muted); text-transform: uppercase; letter-spacing: .8px; margin: 26px 0 10px; }
  .smell { background: var(--panel); border: 1px solid var(--border); border-left: 3px solid var(--amber);
    border-radius: 10px; padding: 10px 14px; margin-bottom: 10px; }
  .smell.high { border-left-color: var(--red); }
  .smell .k { font-family: var(--mono); font-size: 11px; color: var(--amber); }
  .smell.high .k { color: var(--red); }
  .smell .ttl { font-weight: 600; margin: 2px 0; }
  .smell .det { color: var(--muted); font-size: 13px; }
  .fix { float: right; background: var(--accent); color: #04222a; border: 0; font-weight: 600;
    border-radius: 6px; padding: 4px 10px; cursor: pointer; font-size: 12px; }
  .fix:hover { filter: brightness(1.1); }
  .bar-row { display: grid; grid-template-columns: 300px 1fr 130px; gap: 10px; align-items: center;
    padding: 5px 0; border-bottom: 1px solid var(--border); font-size: 13px; }
  .bar-track { height: 12px; background: var(--panel2); border-radius: 4px; overflow: hidden; }
  .bar-fill { height: 100%; background: linear-gradient(90deg, #f87171, #fbbf24); border-radius: 4px; }
  .bar-num { font-family: var(--mono); font-size: 12px; color: var(--muted); text-align: right; }
  .sub { color: var(--muted); font-size: 12px; }
  table.wf { width: 100%; border-collapse: collapse; font-family: var(--mono); font-size: 12px; }
  table.wf th { color: var(--muted); text-align: right; font-weight: 500; padding: 6px 8px;
    border-bottom: 1px solid var(--border); position: sticky; top: 0; background: var(--bg); }
  table.wf th:first-child, table.wf td:first-child { text-align: left; }
  table.wf td { padding: 5px 8px; border-bottom: 1px solid var(--border); text-align: right; white-space: nowrap; }
  table.wf td.left { text-align: left; }
  table.wf tr.tool td { color: var(--muted); font-size: 11.5px; padding-left: 28px; }
  table.wf tr.tool td.dim { color: #64748b; }
  .dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 6px; }
  .dot.ok { background: var(--green); } .dot.err { background: var(--red); } .dot.run { background: var(--amber); }
  .tag { display: inline-block; padding: 0 6px; border-radius: 4px; font-size: 10.5px;
    border: 1px solid var(--border); color: var(--muted); }
  .tag.finish-error { color: var(--red); border-color: #7f1d1d; }
  .tag.finish-tool-calls { color: var(--accent); border-color: #155e75; }
  .compaction { border: 1px dashed #7f1d1d; color: #f87171; border-radius: 8px; padding: 4px 10px;
    font-family: var(--mono); font-size: 11px; margin: 8px 0; display: inline-block; }
  .empty { color: var(--muted); padding: 40px; text-align: center; }
  #toast { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); background: #04222a;
    color: var(--accent); border: 1px solid var(--accent); border-radius: 8px; padding: 8px 16px;
    font-size: 13px; display: none; z-index: 20; }
  .link { font-family: var(--mono); font-size: 11px; color: var(--muted); }
  table.gridt { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  table.gridt th { color: var(--muted); text-align: left; font-weight: 500; padding: 6px 10px; border-bottom: 1px solid var(--border); }
  table.gridt td { padding: 6px 10px; border-bottom: 1px solid var(--border); font-family: var(--mono); font-size: 12px; }
  table.gridt td.soft { color: var(--muted); }
  table.gridt tr.flag td { color: var(--amber); }
  .heat { display: flex; flex-wrap: wrap; gap: 4px; }
  .hcell { padding: 3px 8px; border-radius: 6px; border: 1px solid var(--border); font-family: var(--mono); font-size: 10.5px; color: var(--muted); }
  .hcell .d { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-left: 5px; }
  .hcell .d.bomb { background: var(--red); } .hcell .d.thrash { background: var(--amber); } .hcell .d.cliff { background: var(--accent); }
</style>
</head>
<body>
<header>
  <h1>▲ TokenTrail</h1>
  <span class="meta" id="meta"></span>
  <span class="spacer"></span>
  <button class="ghost" id="refresh">refresh</button>
  <button class="ghost" id="autoref">auto 5s: off</button>
  <button class="ghost" id="viewbtn">across sessions</button>
</header>
<div id="app">
  <div id="sidebar"><div class="empty">loading…</div></div>
  <div id="main"><div class="empty">select a session</div></div>
</div>
<div id="toast"></div>
<script>
(function () {
  "use strict";
  var state = { sessions: [], selected: null, data: null, timer: null, auto: false, view: "session", overview: null };

  function $(id) { return document.getElementById(id); }
  function esc(s) { var d = document.createElement("div"); d.textContent = s == null ? "" : String(s); return d.innerHTML; }
  function fmt(n) { return Math.round(n).toLocaleString("en-US"); }
  function fmt$(n) { return "$" + n.toFixed(n < 0.1 ? 4 : 2); }
  function ago(ts) { if (!ts) return ""; var s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 60) return Math.round(s) + "s ago"; if (s < 3600) return Math.round(s/60) + "m ago";
    if (s < 86400) return Math.round(s/3600) + "h ago"; return Math.round(s/86400) + "d ago"; }
  /** Seconds from the session's start, or null when either side is unknown —
   * never NaN. */
  function offset(anchor, at) {
    if (anchor == null || at == null) return null;
    var dt = Math.round((at - anchor) / 1000);
    return Number.isFinite(dt) && dt >= 0 ? dt : null;
  }
  function toast(msg) { var t = $("toast"); t.textContent = msg; t.style.display = "block";
    setTimeout(function () { t.style.display = "none"; }, 3500); }

  function api(path, opts) { return fetch(path, opts).then(function (r) { return r.json(); }); }

  function loadSessions() {
    return api("/api/sessions").then(function (d) {
      state.sessions = d.sessions || [];
      $("meta").textContent = "OpenCode v" + (d.server ? d.server.version : "?") + " · " + (d.server ? d.server.dbPath : "") + " · :" + (d.server ? d.server.port : "?");
      renderSidebar();
      if (!state.selected && state.sessions.length) select(state.sessions[0].sessionID);
    });
  }

  function sessionTree() {
    var top = [], children = {};
    state.sessions.forEach(function (s) {
      if (s.parentID) { (children[s.parentID] = children[s.parentID] || []).push(s); }
      else top.push(s);
    });
    var rows = [];
    top.forEach(function (s) {
      rows.push({ s: s, depth: 0 });
      (children[s.sessionID] || []).forEach(function (c) { rows.push({ s: c, depth: 1 }); });
    });
    return rows;
  }

  function renderSidebar() {
    var rows = sessionTree();
    if (!rows.length) { $("sidebar").innerHTML = '<div class="empty">no traces yet — run an opencode session with the plugin loaded</div>'; return; }
    $("sidebar").innerHTML = rows.map(function (r) {
      var s = r.s;
      var cls = "srow" + (r.depth ? " child" : "") + (s.sessionID === state.selected ? " active" : "");
      var label = (s.agent ? s.agent + " · " : "") + (s.title || s.sessionID.slice(0, 18));
      return '<div class="' + cls + '" data-id="' + esc(s.sessionID) + '">' +
        '<div class="t">' + esc(label) + '</div>' +
        '<div class="d">' + fmt$(s.cost) + " · " + s.steps + " steps" +
          (s.children ? " · " + s.children + " subs" : "") + " · " + ago(s.lastActivity) + '</div></div>';
    }).join("");
    Array.prototype.forEach.call($("sidebar").children, function (el) {
      el.onclick = function () { select(el.getAttribute("data-id")); };
    });
  }

  function select(id) {
    state.view = "session";
    $("viewbtn").textContent = "across sessions";
    state.selected = id;
    renderSidebar();
    $("main").innerHTML = '<div class="empty">loading…</div>';
    api("/api/sessions/" + encodeURIComponent(id)).then(function (d) {
      state.data = d;
      renderMain();
    }).catch(function () { $("main").innerHTML = '<div class="empty">failed to load</div>'; });
  }

  function renderMain() {
    var a = state.data && state.data.analysis;
    if (!a) { $("main").innerHTML = '<div class="empty">no analysis</div>'; return; }
    var t = a.totals;
    var cachedPct = (t.input + t.cached) > 0 ? (100 * t.cached / (t.input + t.cached)).toFixed(0) : 0;
    var html = "";
    html += '<div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap">' +
      '<h2 style="margin:0;font-size:15px;color:var(--text);text-transform:none;letter-spacing:0">' + esc(a.session.title || a.session.sessionID) + '</h2>' +
      '<a class="link" href="opencode://session/' + esc(a.session.sessionID) + '" title="open in opencode">opencode://session/' + esc(a.session.sessionID.slice(0, 14)) + '…</a>' +
      '<button class="ghost" data-copy="' + esc(a.session.sessionID) + '">copy session id</button>' +
      (a.session.parentID ? '<span class="tag">subagent of ' + esc(a.session.parentID.slice(0, 12)) + '…</span>' : '') +
      (t.revertedCost > 0 ? '<span class="tag" style="color:var(--red);border-color:#7f1d1d">contains reverted work</span>' : '') +
      (state.data.vcsFiles ? '<span class="tag">git: ' + state.data.vcsFiles.count + ' file(s) touched at idle</span>' : '') +
      '</div>';
    html += '<div class="stats">' +
      stat("session cost", fmt$(t.cost + t.auxCost + t.compactionCost), "") +
      stat("steps", t.steps, "") +
      stat("prompt in", fmt(t.input + t.cached), "") +
      stat("cached", cachedPct + "%", "") +
      stat("output", fmt(t.output), "") +
      stat("reasoning", fmt(t.reasoning), "") +
      stat("aux + compaction", fmt$(t.auxCost + t.compactionCost), "") +
      stat("wasted burn", t.revertedCost > 0 ? fmt$(t.revertedCost) : "—", t.revertedCost > 0 ? "warn" : "") +
      '</div>';

    html += "<h2>Token Smells</h2>";
    if (!a.smells.length) html += '<div class="sub">none detected — clean run</div>';
    a.smells.forEach(function (s, i) {
      html += '<div class="smell ' + s.severity + '"><button class="fix" data-smell="' + i + '">patch AGENTS.md</button>' +
        '<div class="k">' + esc(s.kind) + ' · ' + esc(s.severity) + '</div>' +
        '<div class="ttl">' + esc(s.title) + '</div>' +
        '<div class="det">' + esc(s.detail) + '</div></div>';
    });

    html += "<h2>Top Context Polluters — tool output × turns it lingers</h2>";
    var poll = a.delta.polluters.slice(0, 12);
    if (!poll.length) html += '<div class="sub">no sizable tool outputs</div>';
    else {
      var max = poll[0].cumulativeTokens || 1;
      html += poll.map(function (d) {
        var pct = 100 * d.cumulativeTokens / max;
        var label = d.name + (d.inputSummary ? ": " + d.inputSummary : "");
        return '<div class="bar-row">' +
          '<div>' + esc(label.slice(0, 46)) + '<div class="sub">est ' + fmt(d.outputTokens) + ' tokens × ' + d.lingerTurns + ' later steps</div></div>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + pct.toFixed(1) + '%"></div></div>' +
          '<div class="bar-num">' + fmt(d.cumulativeTokens) + ' tok' + (d.cumulativeCostUsd != null ? " · " + fmt$(d.cumulativeCostUsd) : "") + '</div></div>';
      }).join("");
    }

    html += "<h2>Context Blame — last 9 steps</h2>";
    var b = a.blame;
    if (!b || !b.items.length) html += '<div class="sub">no carried tool outputs in the current window</div>';
    else {
      if (b.headline) html += '<div class="smell medium" style="border-left-color:var(--accent)"><div class="ttl" style="color:var(--accent)">' + esc(b.headline) + '</div></div>';
      html += '<div class="bar-row" style="border-bottom:0"><div class="sub">origin (first seen step)</div><div></div><div class="bar-num">share of billed input</div></div>';
      var bmax = b.items[0].contributionTokens || 1;
      html += b.items.map(function (it) {
        var pct = 100 * it.contributionTokens / bmax;
        var share = Math.round(100 * it.share);
        return '<div class="bar-row">' +
          '<div>' + esc(it.name) + (it.inputSummary ? ': ' + esc(it.inputSummary.slice(0, 40)) : '') +
            '<div class="sub">first returned in step ' + it.firstSeenStep + '</div></div>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + pct.toFixed(1) + '%;background:linear-gradient(90deg,#22d3ee,#818cf8)"></div></div>' +
          '<div class="bar-num">' + fmt(it.contributionTokens) + ' tok · ' + share + '%</div></div>';
      }).join("");
      html += '<div class="sub" style="margin-top:6px">window billed input: ' + fmt(b.totalBilled) + ' tokens · traceable (est): ' + fmt(b.attributedTotal) + ' (' + Math.round(100 * b.attributedShare) + '%)</div>';
    }

    html += "<h2>Live Nudges</h2>";
    var nudges = (state.data.nudges || []);
    if (!nudges.length) html += '<div class="sub">none — the agent stayed out of trouble (or nudges are disabled via options.nudges=false)</div>';
    else {
      html += nudges.map(function (n) {
        var since = offset(a.session.timeCreated, n.time);
        return '<div class="smell ' + (n.removedAt ? 'medium' : 'high') + '" style="border-left-color:' + (n.removedAt ? 'var(--green)' : 'var(--amber)') + '">' +
          '<div class="k">' + esc(n.kind) + (since != null ? ' · +' + since + 's' : '') + (n.removedAt ? ' · cleared' : ' · active') + '</div>' +
          '<div class="det">' + esc(n.text) + '</div></div>';
      }).join("");
    }

    html += "<h2>Prompt Mutations</h2>";
    var muts = (state.data.mutations || []);
    if (!muts.length) html += '<div class="sub">no instruction/config/model/mcp changes recorded in this session</div>';
    else {
      html += muts.slice(-12).map(function (m) {
        var since = offset(a.session.timeCreated, m.time);
        return '<div class="compaction" style="border-color:#155e75;color:var(--accent)">✎ ' + esc(m.kind) + (m.detail ? " · " + esc(m.detail) : "") + (since != null ? ' · +' + since + 's' : '') + '</div>';
      }).join(" ");
    }

    html += "<h2>Turn Waterfall</h2>";
    html += waterfall(a);
    $("main").innerHTML = html;

    Array.prototype.forEach.call($("main").querySelectorAll("button.fix"), function (btn) {
      btn.onclick = function () { sendPatch(Number(btn.getAttribute("data-smell"))); };
    });
    Array.prototype.forEach.call($("main").querySelectorAll("[data-copy]"), function (btn) {
      btn.onclick = function () { navigator.clipboard && navigator.clipboard.writeText(btn.getAttribute("data-copy")); toast("session id copied"); };
    });
  }

  function stat(l, v, cls) { return '<div class="stat ' + cls + '"><div class="l">' + esc(l) + '</div><div class="v">' + esc(v) + '</div></div>'; }

  function waterfall(a) {
    var segs = a.delta.segments || [];
    if (!segs.length) return '<div class="sub">no steps recorded</div>';
    var html = "";
    segs.forEach(function (seg, si) {
      var marks = (state.data.compactions || []).filter(function (c) { return si === segs.length - 1 || true; });
      if (si > 0) html += '<div class="compaction">⇠ compaction — history rewritten, delta resets here</div>';
      html += '<table class="wf"><thead><tr><th>step</th><th>model</th><th>in (cached)</th><th>out</th><th>reason</th><th>cost</th><th>finish</th><th>ttft</th></tr></thead><tbody>';
      var toolsByMsg = {};
      seg.toolCalls.forEach(function (c) { (toolsByMsg[c.messageID] = toolsByMsg[c.messageID] || []).push(c); });
      seg.turns.forEach(function (turn, i) {
        var label = a.session.parentID ? turn.agent || "?" : String(i + 1);
        html += '<tr><td class="left">#' + esc(label) + '</td><td class="left">' + esc((turn.modelID || "?").slice(0, 24)) + '</td>' +
          '<td>' + fmt(turn.tokens.input + turn.tokens.cacheRead) + (turn.tokens.cacheRead ? ' <span class="sub">(' + fmt(turn.tokens.cacheRead) + ' cached)</span>' : '') + '</td>' +
          '<td>' + fmt(turn.tokens.output) + '</td><td>' + fmt(turn.tokens.reasoning) + '</td>' +
          '<td>' + fmt$(turn.cost) + '</td>' +
          '<td><span class="tag finish-' + esc(turn.finish || "unknown") + '">' + esc(turn.finish || "?") + '</span></td>' +
          '<td>' + (turn.firstTokenLatencyMs != null ? (turn.firstTokenLatencyMs / 1000).toFixed(1) + "s" : "—") + '</td></tr>';
        if (turn.error) html += '<tr class="tool"><td class="left dim" colspan="8">⨯ ' + esc(turn.error.slice(0, 160)) + '</td></tr>';
        var tools = toolsByMsg[turn.messageID] || [];
        var deltas = {};
        a.delta.deltas.forEach(function (d) { deltas[d.toolID] = d; });
        tools.forEach(function (c) {
          var d = deltas[c.toolID];
          var est = d ? fmt(d.outputTokens) : "";
          var cum = d ? fmt(d.cumulativeTokens) + " tok" + (d.cumulativeCostUsd != null ? " · " + fmt$(d.cumulativeCostUsd) : "") + " over " + d.lingerTurns + " turns" : "";
          html += '<tr class="tool"><td class="left"><span class="dot ' + (c.status === "success" ? "ok" : c.status === "failed" ? "err" : "run") + '"></span>' + esc(c.name) +
            ' <span class="dim">' + esc((c.inputSummary || "").slice(0, 64)) + '</span></td>' +
            '<td class="dim">est out: ' + est + '</td><td colspan="4" class="dim">' + esc(cum) + '</td><td colspan="2"></td></tr>';
        });
      });
      html += "</tbody></table>";
    });
    return html;
  }

  function sendPatch(smellIndex) {
    toast("sending patch prompt to the session…");
    api("/api/patch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionID: state.selected, smell: smellIndex, send: true }),
    }).then(function (d) {
      if (d.ok) toast("patch prompt queued in session — the model will reply with a 3-line AGENTS.md patch");
      else toast("failed: " + (d.error || "unknown"));
    });
  }

  $("refresh").onclick = function () { loadSessions(); if (state.selected) select(state.selected); else if (state.view === "overview") loadOverview(); };
  $("viewbtn").onclick = function () {
    if (state.view === "session") { state.view = "overview"; $("viewbtn").textContent = "back to session"; loadOverview(); }
    else { state.view = "session"; $("viewbtn").textContent = "across sessions"; if (state.selected) select(state.selected); }
  };
  $("autoref").onclick = function () {
    state.auto = !state.auto;
    $("autoref").textContent = "auto 5s: " + (state.auto ? "on" : "off");
    if (state.timer) clearInterval(state.timer);
    if (state.auto) state.timer = setInterval(function () {
      loadSessions();
      if (state.view === "overview") loadOverview();
    }, 5000);
  };

  function loadOverview() {
    $("main").innerHTML = '<div class="empty">analyzing sessions…</div>';
    api("/api/overview").then(function (d) { state.overview = d; renderOverview(); });
  }

  function renderOverview() {
    var o = state.overview;
    if (!o) return;
    var html = '<h2 style="margin-top:4px">Across Sessions</h2>';
    html += '<div class="stats">' +
      stat("sessions analyzed", o.analyzedSessions, "") +
      stat("trap clusters", o.traps.length, "") +
      stat("flagged routing rows", o.routing.filter(function (r) { return r.flag; }).length, o.routing.some(function (r) { return r.flag; }) ? "warn" : "") +
      '</div>';

    html += "<h2>Recurring Token Traps — same expensive habit, many sessions</h2>";
    if (!o.traps.length) html += '<div class="sub">no repeated habits yet</div>';
    else {
      html += '<table class="gridt"><tr><th>kind</th><th>signature</th><th>sessions</th><th>times</th><th>worst example</th></tr>' +
        o.traps.map(function (t) {
          return '<tr><td class="soft">' + esc(t.kind) + '</td><td>' + esc(t.signature) + '</td>' +
            '<td>' + t.sessions.length + '</td><td>' + t.occurrences + '</td>' +
            '<td class="soft">' + esc((t.worstExample || "").slice(0, 70)) + '</td></tr>';
        }).join("") + "</table>";
    }

    html += "<h2>Model Routing — observed spend per agent + model</h2>";
    if (!o.routing.length) html += '<div class="sub">no data</div>';
    else {
      html += '<table class="gridt"><tr><th>agent</th><th>model</th><th>sessions</th><th>steps</th><th>cost</th><th>$/step</th><th>ttft</th><th>success</th></tr>' +
        o.routing.map(function (r) {
          return '<tr' + (r.flag ? ' class="flag"' : '') + '><td class="soft">' + esc(r.agent) + '</td><td>' + esc(r.model) + '</td>' +
            '<td>' + r.sessions + '</td><td>' + r.steps + '</td><td>' + fmt$(r.cost) + '</td><td>' + fmt$(r.costPerStep) + '</td>' +
            '<td>' + (r.avgFirstTokenMs != null ? (r.avgFirstTokenMs / 1000).toFixed(1) + "s" : "—") + '</td>' +
            '<td>' + Math.round(100 * r.successRate) + '%</td></tr>' +
            (r.flag ? '<tr class="flag"><td colspan="8" style="font-family:inherit">▲ ' + esc(r.flag) + '</td></tr>' : '');
        }).join("") + "</table>";
    }

    html += "<h2>Smell Heatmap — recent sessions</h2>";
    html += '<div class="heat">' + o.sessions.slice(0, 24).map(function (s) {
      var dots = (s.smellKinds || []).map(function (k) {
        var cls = k === "context_bomb" ? "bomb" : k === "thrash_loop" ? "thrash" : "cliff";
        return '<span class="d ' + cls + '"></span>';
      }).join("");
      return '<span class="hcell" data-sid="' + esc(s.sessionID) + '" style="cursor:pointer">' + esc((s.title || s.sessionID.slice(0, 10)).slice(0, 22)) + dots + '</span>';
    }).join("") + '</div>';
    $("main").innerHTML = html;
    Array.prototype.forEach.call($("main").querySelectorAll(".hcell"), function (el) {
      el.onclick = function () { select(el.getAttribute("data-sid")); };
    });
  }

  loadSessions();
})();
</script>
</body>
</html>`
