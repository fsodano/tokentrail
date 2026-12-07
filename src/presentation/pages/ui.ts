// The localhost:4319 page. Single dark view, no dependencies, no build step:
// vanilla JS + fetch against the plugin's JSON API. Kept as one string so the
// plugin can serve it straight from memory.
//
// The page is one document for every view: the path says what it shows
// (`/session/<id>`, `/project/<key>`, `/overview`), so each view is a link
// worth sharing. The route table is injected from `presentation/links.ts` so
// the page and the server cannot drift apart.

import { UI_ROUTES } from "../links.ts"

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
  /* The header's height changes with the content (the db path wraps), so the
     app takes the space the header leaves instead of guessing at 44px. */
  body { margin: 0; background: var(--bg); color: var(--text);
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
  a { color: var(--accent); text-decoration: none; }
  header { display: flex; align-items: center; gap: 16px; padding: 10px 16px;
    border-bottom: 1px solid var(--border); background: var(--panel); position: sticky; top: 0; z-index: 5;
    flex-wrap: wrap; }
  header h1 { font-size: 15px; margin: 0; letter-spacing: .5px; }
  header .meta { color: var(--muted); font-family: var(--mono); font-size: 11px; overflow-wrap: anywhere; }
  header .spacer { flex: 1; }
  button.ghost { background: none; border: 1px solid var(--border); color: var(--muted);
    border-radius: 6px; padding: 3px 10px; cursor: pointer; font-size: 12px; }
  button.ghost:hover { color: var(--text); border-color: var(--accent); }
  /* minmax(0, 1fr): a grid item's default min-width is auto, so the wide
     tables would push the column wider than the viewport. */
  #app { display: grid; grid-template-columns: 300px minmax(0, 1fr); flex: 1; min-height: 0; }
  #sidebar { border-right: 1px solid var(--border); overflow-y: auto; padding: 8px; min-width: 0; }
  .srow { padding: 8px 10px; border-radius: 8px; cursor: pointer; margin-bottom: 2px; }
  .srow:hover { background: var(--panel2); }
  .srow.active { background: var(--panel2); outline: 1px solid var(--border); }
  .srow .t { font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .srow .d { color: var(--muted); font-family: var(--mono); font-size: 11px; margin-top: 2px; }
  .srow.child { margin-left: 18px; border-left: 2px solid var(--border); padding-left: 12px; }
  #main { overflow-y: auto; padding: 16px 22px 60px; min-width: 0; }
  /* Below 760px the two columns cannot coexist: the sidebar stacks above the
     content instead of squeezing the main pane into a sliver. */
  @media (max-width: 760px) {
    #app { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
    #sidebar { border-right: none; border-bottom: 1px solid var(--border); max-height: 40vh; }
    #main { padding: 12px 12px 40px; }
    header { gap: 8px; padding: 8px 10px; }
  }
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
  .bar-row { display: grid; grid-template-columns: minmax(0, 300px) minmax(0, 1fr) 130px; gap: 10px; align-items: center;
    padding: 5px 0; border-bottom: 1px solid var(--border); font-size: 13px; }
  .bar-track { height: 12px; background: var(--panel2); border-radius: 4px; overflow: hidden; }
  .bar-fill { height: 100%; background: linear-gradient(90deg, #f87171, #fbbf24); border-radius: 4px; }
  .bar-num { font-family: var(--mono); font-size: 12px; color: var(--muted); text-align: right; }
  .sub { color: var(--muted); font-size: 12px; }
  /* A wide table scrolls inside its own box instead of widening the document. */
  .tablewrap { overflow-x: auto; max-width: 100%; }
  table.wf { width: 100%; border-collapse: collapse; font-family: var(--mono); font-size: 12px; }
  table.wf th { color: var(--muted); text-align: right; font-weight: 500; padding: 6px 8px;
    border-bottom: 1px solid var(--border); position: sticky; top: 0; background: var(--bg); }
  table.wf th:first-child, table.wf td:first-child { text-align: left; }
  table.wf td { padding: 5px 8px; border-bottom: 1px solid var(--border); text-align: right; white-space: nowrap; }
  table.wf td.left { text-align: left; }
  table.wf tr.tool td { color: var(--muted); font-size: 11.5px; padding-left: 28px; }
  table.wf tr.tool td.dim { color: #64748b; }
  /* A tool's arguments are one long token: let it wrap instead of stretching
     the table past the viewport. */
  table.wf td.sig { white-space: normal; overflow-wrap: anywhere; max-width: 420px; }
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
  /* A long signature wraps instead of cutting the table off. */
  table.gridt td.wrap { white-space: normal; overflow-wrap: anywhere; min-width: 160px; }
  table.gridt tr.note-price td { color: var(--amber); }
  table.gridt tr.note-context td { color: var(--accent); }
  .note { display: block; font-family: inherit; font-size: 12px; margin-top: 2px; }
  .heat { display: flex; flex-wrap: wrap; gap: 4px; }
  .hcell { padding: 3px 8px; border-radius: 6px; border: 1px solid var(--border); font-family: var(--mono);
    font-size: 10.5px; color: var(--muted); text-decoration: none; max-width: 240px; }
  .hcell .label { display: inline-block; max-width: 200px; overflow: hidden; text-overflow: ellipsis;
    white-space: nowrap; vertical-align: bottom; }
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
<script>window.TT = __TT_ROUTES__;</script>
<script>
(function () {
  "use strict";
  var TT = window.TT || { session: "/session/", project: "/project/", overview: "/overview" };
  var state = { sessions: [], projects: [], selected: null, lastSession: null, data: null,
    timer: null, auto: false, view: "session", overview: null, project: null };
  // How many tool calls one step draws before the rest are counted. A thrash
  // loop can issue hundreds of calls in one step: the tail is reported as
  // "+N more", never dropped without a count.
  var TOOLS_PER_STEP = 20;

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

  // -- routing ---------------------------------------------------------------
  // One document, many views: the path names the view, so every view is a
  // link worth sharing. Each view writes its own path back, and the back
  // button replays the path.

  function decode(value) {
    try { return decodeURIComponent(value); } catch (err) { return value; }
  }

  function routeFromLocation() {
    var p = location.pathname;
    if (p === TT.overview) return { kind: "overview" };
    if (p.indexOf(TT.session) === 0) return { kind: "session", id: decode(p.slice(TT.session.length)) };
    if (p.indexOf(TT.project) === 0) return { kind: "project", key: decode(p.slice(TT.project.length)) };
    return { kind: "root" };
  }

  function sessionPath(id) { return TT.session + encodeURIComponent(id); }
  function projectPath(key) { return TT.project + encodeURIComponent(key); }

  function navigate(path, replace) {
    try {
      if (replace) history.replaceState({}, "", path);
      else history.pushState({}, "", path);
    } catch (err) { /* no history: the URL still works on reload */ }
  }

  function applyRoute(route, opts) {
    opts = opts || {};
    if (route.kind === "overview") { showOverview(opts); return; }
    if (route.kind === "project") { showProject(route.key, opts); return; }
    if (route.kind === "session") { select(route.id, opts); return; }
    // The root shows the newest session and rewrites the path to it, so the
    // dashboard always rests on a linkable page.
    if (state.sessions.length) select(state.sessions[0].sessionID, { history: opts.history, replace: true });
    else {
      state.view = "session";
      renderSidebar();
      $("main").innerHTML = '<div class="empty">no traces yet — run an opencode session with the plugin loaded</div>';
    }
  }

  function loadSessions() {
    return api("/api/sessions").then(function (d) {
      state.sessions = d.sessions || [];
      $("meta").textContent = "OpenCode v" + (d.server ? d.server.version : "?") + " · " + (d.server ? d.server.dbPath : "") + " · :" + (d.server ? d.server.port : "?");
      renderSidebar();
    }).catch(function (err) {
      // Without this the sidebar stays on "loading…" forever after a failed
      // fetch. The error replaces the sidebar's contents; the failure is
      // passed on so the caller can react too.
      $("sidebar").innerHTML = '<div class="empty">could not load sessions: ' + esc(err && err.message ? err.message : String(err)) + '</div>';
      throw err;
    });
  }

  function visibleSessions() {
    if (state.view === "project" && state.project) {
      var key = state.project.key;
      return state.sessions.filter(function (s) { return s.project && s.project.key === key; });
    }
    return state.sessions;
  }

  function sessionTree() {
    var top = [], children = {};
    visibleSessions().forEach(function (s) {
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
    if (!rows.length) {
      $("sidebar").innerHTML = '<div class="empty">no traces yet — run an opencode session with the plugin loaded</div>';
      return;
    }
    $("sidebar").innerHTML = rows.map(function (r) {
      var s = r.s;
      var cls = "srow" + (r.depth ? " child" : "") + (s.sessionID === state.selected ? " active" : "");
      var label = (s.agent ? s.agent + " · " : "") + (s.title || s.sessionID.slice(0, 18));
      return '<div class="' + cls + '" data-id="' + esc(s.sessionID) + '">' +
        '<div class="t">' + esc(label) + '</div>' +
        '<div class="d">' + fmt$(s.cost) + " · " + s.steps + " steps" +
          (s.children ? " · " + s.children + " subs" : "") + " · " + ago(s.lastActivity) +
          (s.project ? " · " + esc(s.project.name) : "") + '</div></div>';
    }).join("");
    Array.prototype.forEach.call($("sidebar").children, function (el) {
      el.onclick = function () { select(el.getAttribute("data-id")); };
    });
  }

  function select(id, opts) {
    opts = opts || {};
    state.view = "session";
    state.project = null;
    state.selected = id;
    state.lastSession = id;
    $("viewbtn").textContent = "across sessions";
    renderSidebar();
    $("main").innerHTML = '<div class="empty">loading…</div>';
    api("/api/sessions/" + encodeURIComponent(id)).then(function (d) {
      if (d && d.error) { $("main").innerHTML = '<div class="empty">' + esc(d.error) + '</div>'; return; }
      state.data = d;
      renderMain();
    }).catch(function (err) {
      $("main").innerHTML = '<div class="empty">could not load session: ' + esc(err && err.message ? err.message : String(err)) + '</div>';
    });
    if (opts.history !== false) navigate(sessionPath(id), opts.replace === true);
  }

  function showOverview(opts) {
    opts = opts || {};
    state.view = "overview";
    state.selected = null;
    state.project = null;
    $("viewbtn").textContent = "back to session";
    renderSidebar();
    loadOverview();
    if (opts.history !== false) navigate(TT.overview, opts.replace === true);
  }

  function showProject(key, opts) {
    opts = opts || {};
    api("/api/projects").then(function (d) {
      var projects = (d && d.projects) || [];
      state.projects = projects;
      var found = null;
      projects.forEach(function (p) { if (p.key === key) found = p; });
      state.view = "project";
      state.selected = null;
      state.project = found;
      $("viewbtn").textContent = "across sessions";
      renderSidebar();
      if (found) renderProject(found);
      else $("main").innerHTML = '<div class="empty">unknown project</div>';
      if (opts.history !== false) navigate(projectPath(key), opts.replace === true);
    }).catch(function () { $("main").innerHTML = '<div class="empty">failed to load project</div>'; });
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
      '<button class="ghost" data-copy-link="' + esc(state.data.url || "") + '">copy link</button>' +
      (state.data.project ? '<a class="link" href="' + esc(state.data.project.path) + '" data-project="' + esc(state.data.project.key) + '">project: ' + esc(state.data.project.name) + '</a>' : '') +
      (a.session.parentID ? '<span class="tag">subagent of ' + esc(a.session.parentID.slice(0, 12)) + '…</span>' : '') +
      (t.revertedCost > 0 ? '<span class="tag" style="color:var(--red);border-color:#7f1d1d">contains reverted work</span>' : '') +
      (state.data.vcsFiles ? '<span class="tag">git: ' + state.data.vcsFiles.count + ' file(s) touched at run end</span>' : '') +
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
          '<div class="bar-num">' + fmt(d.cumulativeTokens) + ' tok' + (d.cumulativeCostUsd != null ? " · " + fmt$(d.cumulativeCostUsd) : '') + '</div></div>';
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
    wireLinks();
  }

  /** The links inside the main pane: copy a canonical URL, jump to a session
   * or a project without leaving the page. */
  function wireLinks() {
    Array.prototype.forEach.call($("main").querySelectorAll("[data-copy-link]"), function (btn) {
      btn.onclick = function () {
        var value = btn.getAttribute("data-copy-link");
        navigator.clipboard && navigator.clipboard.writeText(value);
        toast("link copied");
      };
    });
    Array.prototype.forEach.call($("main").querySelectorAll("a[data-sid]"), function (el) {
      el.onclick = function (event) {
        event.preventDefault();
        select(el.getAttribute("data-sid"));
      };
    });
    Array.prototype.forEach.call($("main").querySelectorAll("a[data-project]"), function (el) {
      el.onclick = function (event) {
        event.preventDefault();
        showProject(el.getAttribute("data-project"));
      };
    });
  }

  function renderProject(p) {
    var html = '<div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap">' +
      '<h2 style="margin:0;font-size:15px;color:var(--text);text-transform:none;letter-spacing:0">' + esc(p.name) + '</h2>' +
      '<span class="tag">' + esc(p.directory) + '</span>' +
      '<button class="ghost" data-copy-link="' + esc(p.url) + '">copy link</button>' +
      '</div>';
    html += '<div class="stats">' +
      stat("project cost", fmt$(p.cost), "") +
      stat("sessions", p.sessions, "") +
      stat("steps", p.steps, "") +
      stat("tokens", fmt(p.tokens), "") +
      '</div>';
    html += "<h2>Sessions in this project</h2>";
    var rows = state.sessions.filter(function (s) { return s.project && s.project.key === p.key; });
    if (!rows.length) html += '<div class="sub">no sessions in this project yet</div>';
    else {
      html += '<div class="tablewrap"><table class="gridt"><tr><th>session</th><th>cost</th><th>steps</th><th>last activity</th></tr>' +
        rows.map(function (s) {
          var label = s.title || s.sessionID.slice(0, 18);
          return '<tr><td><a href="' + esc(s.path) + '" data-sid="' + esc(s.sessionID) + '">' + esc(label) + '</a></td>' +
            '<td>' + fmt$(s.cost) + '</td><td>' + s.steps + '</td><td>' + ago(s.lastActivity) + '</td></tr>';
        }).join("") + "</table></div>";
    }
    $("main").innerHTML = html;
    wireLinks();
  }

  function stat(l, v, cls) { return '<div class="stat ' + cls + '"><div class="l">' + esc(l) + '</div><div class="v">' + esc(v) + '</div></div>'; }

  function waterfall(a) {
    var segs = a.delta.segments || [];
    if (!segs.length) return '<div class="sub">no steps recorded</div>';
    // Built once per render: rebuilding it inside the per-turn loop made the
    // render O(turns x tools x deltas).
    var deltas = {};
    (a.delta.deltas || []).forEach(function (d) { deltas[d.toolID] = d; });
    var html = "";
    segs.forEach(function (seg, si) {
      if (si > 0) html += '<div class="compaction">⇠ compaction — history rewritten, delta resets here</div>';
      html += '<div class="tablewrap"><table class="wf"><thead><tr><th>step</th><th>model</th><th>in (cached)</th><th>out</th><th>reason</th><th>cost</th><th>finish</th><th>ttft</th></tr></thead><tbody>';
      var toolsByMsg = {};
      (seg.toolCalls || []).forEach(function (c) { (toolsByMsg[c.messageID] = toolsByMsg[c.messageID] || []).push(c); });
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
        // A step can issue hundreds of tool calls. The first ones are drawn;
        // the rest are counted, never dropped silently.
        var shown = tools.slice(0, TOOLS_PER_STEP);
        shown.forEach(function (c) {
          var d = deltas[c.toolID];
          var est = d ? fmt(d.outputTokens) : "";
          var cum = d ? fmt(d.cumulativeTokens) + " tok" + (d.cumulativeCostUsd != null ? " · " + fmt$(d.cumulativeCostUsd) : "") + " over " + d.lingerTurns + " turns" : "";
          html += '<tr class="tool"><td class="left sig"><span class="dot ' + (c.status === "success" ? "ok" : c.status === "failed" ? "err" : "run") + '"></span>' + esc(c.name) +
            ' <span class="dim">' + esc(c.inputSummary || "") + '</span></td>' +
            '<td class="dim">est out: ' + est + '</td><td colspan="4" class="dim">' + esc(cum) + '</td><td colspan="2"></td></tr>';
        });
        var hidden = tools.length - shown.length;
        if (hidden > 0) {
          html += '<tr class="tool"><td class="left dim" colspan="8">+ ' + fmt(hidden) + ' more tool call' + (hidden === 1 ? "" : "s") + ' in this step</td></tr>';
        }
      });
      html += "</tbody></table></div>";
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

  /** Re-render whatever the path points at, without touching the history. */
  function refreshCurrent() {
    if (state.view === "overview") { loadOverview(); return; }
    if (state.view === "project") {
      if (state.project) renderProject(state.project);
      renderSidebar();
      return;
    }
    if (state.selected) select(state.selected, { history: false });
  }

  $("refresh").onclick = function () {
    loadSessions().then(refreshCurrent).catch(function () {
      // loadSessions already showed the error in the sidebar.
    });
  };
  $("viewbtn").onclick = function () {
    if (state.view === "overview") {
      var id = state.lastSession || (state.sessions[0] && state.sessions[0].sessionID);
      if (id) { select(id); return; }
      state.view = "session";
      $("viewbtn").textContent = "across sessions";
      renderSidebar();
      $("main").innerHTML = '<div class="empty">select a session</div>';
      navigate("/");
      return;
    }
    state.lastSession = state.selected || state.lastSession;
    showOverview({});
  };
  $("autoref").onclick = function () {
    state.auto = !state.auto;
    $("autoref").textContent = "auto 5s: " + (state.auto ? "on" : "off");
    if (state.timer) clearInterval(state.timer);
    if (state.auto) state.timer = setInterval(function () {
      loadSessions().then(refreshCurrent).catch(function () {
        // loadSessions already showed the error in the sidebar; the next
        // tick tries again.
      });
    }, 5000);
  };

  window.addEventListener("popstate", function () {
    applyRoute(routeFromLocation(), { history: false });
  });

  function loadOverview() {
    $("main").innerHTML = '<div class="empty">analyzing sessions…</div>';
    api("/api/overview").then(function (d) { state.overview = d; renderOverview(); }).catch(function (err) {
      // The placeholder used to stay forever after a failed fetch.
      $("main").innerHTML = '<div class="empty">could not analyze sessions: ' + esc(err && err.message ? err.message : String(err)) + '</div>';
    });
  }

  function renderOverview() {
    var o = state.overview;
    if (!o) return;
    var html = '<h2 style="margin-top:4px">Across Sessions</h2>';
    html += '<div class="stats">' +
      stat("sessions analyzed", o.analyzedSessions, "") +
      stat("trap clusters", o.traps.length, "") +
      stat("routing rows with a note", o.routing.filter(function (r) { return r.priceNote || r.contextNote; }).length,
        o.routing.some(function (r) { return r.priceNote || r.contextNote; }) ? "warn" : "") +
      '</div>';

    html += "<h2>Recurring Token Traps — same expensive habit, many sessions</h2>";
    if (!o.traps.length) html += '<div class="sub">no repeated habits yet</div>';
    else {
      html += '<div class="tablewrap"><table class="gridt"><tr><th>kind</th><th>signature</th><th>sessions</th><th>times</th><th>worst example</th></tr>' +
        o.traps.map(function (t) {
          var worst = t.worstExample || "";
          // Truncated by the CSS, with the full text in the title attribute:
          // slicing the string here cut words in half.
          return '<tr><td class="soft">' + esc(t.kind) + '</td><td class="wrap">' + esc(t.signature) + '</td>' +
            '<td>' + t.sessions.length + '</td><td>' + t.occurrences + '</td>' +
            '<td class="soft wrap" title="' + esc(worst) + '">' + esc(worst) + '</td></tr>';
        }).join("") + "</table></div>";
    }

    html += "<h2>Model Routing — observed spend per agent + model</h2>";
    if (!o.routing.length) html += '<div class="sub">no data</div>';
    else {
      html += '<div class="sub">Cost per step is context size × price per token. A note names which of the two is driving the spend. Rows are grouped by the session’s latest turn’s agent and model.</div>';
      html += '<div class="tablewrap"><table class="gridt"><tr><th>agent</th><th>model</th><th>sessions</th><th>steps</th><th>cost</th><th>$/step</th><th>ctx/step</th><th>$/M tok</th><th>ttft</th><th>success</th></tr>' +
        o.routing.map(function (r) {
          var notes = "";
          if (r.priceNote) notes += '<span class="note">▲ ' + esc(r.priceNote) + '</span>';
          if (r.contextNote) notes += '<span class="note">▲ ' + esc(r.contextNote) + '</span>';
          var cls = r.priceNote ? "note-price" : (r.contextNote ? "note-context" : "");
          return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td class="soft">' + esc(r.agent) + '</td><td>' + esc(r.model) + '</td>' +
            '<td>' + r.sessions + '</td><td>' + r.steps + '</td><td>' + fmt$(r.cost) + '</td><td>' + fmt$(r.costPerStep) + '</td>' +
            '<td>' + fmt(Math.round(r.avgContextPerStep || 0)) + '</td>' +
            '<td>' + (r.costPerMillionTokens != null ? "$" + r.costPerMillionTokens.toFixed(4) : "—") + '</td>' +
            '<td>' + (r.avgFirstTokenMs != null ? (r.avgFirstTokenMs / 1000).toFixed(1) + "s" : "—") + '</td>' +
            // No settled outcome anywhere in the group means "not finished
            // yet", not "always failed".
            '<td>' + (r.successRate != null ? Math.round(100 * r.successRate) + '%' : "—") + '</td></tr>' +
            (notes ? '<tr class="' + cls + '"><td colspan="10" style="font-family:inherit">' + notes + '</td></tr>' : '');
        }).join("") + "</table></div>";
    }

    html += "<h2>Smell Heatmap — recent sessions</h2>";
    html += '<div class="heat">' + o.sessions.slice(0, 24).map(function (s) {
      var dots = (s.smellKinds || []).map(function (k) {
        var cls = k === "context_bomb" ? "bomb" : k === "thrash_loop" ? "thrash" : "cliff";
        return '<span class="d ' + cls + '"></span>';
      }).join("");
      var label = s.title || s.sessionID.slice(0, 10);
      // Truncated by the CSS, with the full text in the title attribute.
      return '<a class="hcell" href="' + esc(s.path) + '" data-sid="' + esc(s.sessionID) + '" title="' + esc(label) + '">' +
        '<span class="label">' + esc(label) + '</span>' + dots + '</a>';
    }).join("") + '</div>';
    $("main").innerHTML = html;
    wireLinks();
  }

  // The first load decides what the path shows. When the session list cannot
  // be fetched, say so in the main pane instead of leaving it on "select a
  // session".
  loadSessions().then(function () {
    applyRoute(routeFromLocation(), { replace: true });
  }).catch(function (err) {
    $("main").innerHTML = '<div class="empty">could not load sessions: ' + esc(err && err.message ? err.message : String(err)) + '</div>';
  });
})();
</script>
</body>
</html>`

/** The dashboard page with its route table filled in. */
export const uiHtml = (): string => UI_HTML.replace("__TT_ROUTES__", JSON.stringify(UI_ROUTES))
