// The localhost:4319 page. Single dark view, no dependencies, no build step:
// vanilla JS + fetch against the plugin's JSON API. Kept as one string so the
// plugin can serve it straight from memory.
//
// The page is one document for every view: the path says what it shows
// (`/session/<id>`, `/project/<key>`, `/overview`), so each view is a link
// worth sharing. The route table is injected from `presentation/links.ts` so
// the page and the server cannot drift apart.

import { UI_ROUTES } from "../links.ts"
import { ISSUE_COPY } from "./issue-copy.ts"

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
  /* flex-wrap: nowrap: a wrapped header put a single button on a line of its
     own, left-aligned, which read as a stray button. The buttons stay
     together in .actions and the meta line is the part that gives way. */
  header { display: flex; align-items: center; gap: 16px; padding: 10px 16px;
    border-bottom: 1px solid var(--border); background: var(--panel); position: sticky; top: 0; z-index: 5;
    flex-wrap: nowrap; }
  header h1 { font-size: 15px; margin: 0; letter-spacing: .5px; flex: 0 0 auto; }
  /* The meta line is the one part of the header that may be cut short: it
     shrinks and ends in an ellipsis instead of pushing a button onto a line
     of its own. */
  header .meta { color: var(--muted); font-family: var(--mono); font-size: 11px;
    flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
    white-space: nowrap; overflow-wrap: normal; }
  header .actions { display: flex; align-items: center; gap: 16px; flex: 0 0 auto; }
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
    header { gap: 8px; padding: 8px 10px; flex-wrap: wrap; }
    /* The title takes its own row and the three buttons share the next one,
       right-aligned. The db path is the part that goes: it is the least
       useful thing on the line and the header must not grow. */
    header h1 { flex: 1 1 100%; }
    header .meta { display: none; }
    header .actions { flex: 1 1 100%; justify-content: flex-end; }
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
  /* min-width: max-content: the table keeps the width its columns need
     instead of shrinking to fit a narrow pane. Without it the browser
     squeezes the one shrinkable column (the tool signature) down to its
     minimum-content width, which overflow-wrap: anywhere allows to be a
     single character. The overflow then scrolls inside .tablewrap. */
  table.wf { width: 100%; min-width: max-content; border-collapse: collapse; font-family: var(--mono); font-size: 12px; }
  table.wf th { color: var(--muted); text-align: right; font-weight: 500; padding: 6px 8px;
    border-bottom: 1px solid var(--border); position: sticky; top: 0; background: var(--bg); }
  table.wf th:first-child, table.wf td:first-child { text-align: left; }
  table.wf td { padding: 5px 8px; border-bottom: 1px solid var(--border); text-align: right; white-space: nowrap; }
  table.wf td.left { text-align: left; }
  table.wf tr.tool td { color: var(--muted); font-size: 11.5px; padding-left: 28px; }
  table.wf tr.tool td.dim { color: #64748b; }
  /* A tool's arguments are one long token: let it wrap instead of stretching
     the table past the viewport. The min-width is the invariant that stops
     the column from collapsing to one character per line when the pane is
     narrower than the table: the table scrolls sideways instead. */
  table.wf td.sig { white-space: normal; overflow-wrap: anywhere; max-width: 420px; min-width: 220px; vertical-align: top; }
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
  /* The two attributions sit beside each other: the whole-session routing
     table and the per-turn spend series. The routing table has ten columns
     and the series six, so the table gets the wider track; the grid's
     minmax(0, 1fr) keeps the wide table from pushing the pane wider than
     the viewport, and the single column at the narrow end keeps both
     readable on a phone. */
  .routing { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
    gap: 16px; align-items: start; }
  /* Below the two-column threshold the series goes under the table. */
  @media (max-width: 1100px) {
    .routing { grid-template-columns: minmax(0, 1fr); }
  }
  .routing .rcol { min-width: 0; }
  .routing .rhead { font-size: 12px; color: var(--accent); letter-spacing: .4px;
    margin-bottom: 4px; }
  .heat { display: flex; flex-wrap: wrap; gap: 4px; }
  .hcell { padding: 3px 8px; border-radius: 6px; border: 1px solid var(--border); font-family: var(--mono);
    font-size: 10.5px; color: var(--muted); text-decoration: none; max-width: 240px;
    /* The cell is a pill: the label inside it is the link, the dots beside it
       are the explainers. */
    display: inline-flex; align-items: center; }
  .hcell .label { display: inline-block; max-width: 200px; overflow: hidden; text-overflow: ellipsis;
    white-space: nowrap; vertical-align: bottom; }
  .hcell .d { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-left: 5px; }
  .hcell .d.bomb { background: var(--red); } .hcell .d.thrash { background: var(--amber); } .hcell .d.cliff { background: var(--accent); }
  .hcell-link { color: inherit; text-decoration: none; }
  /* An explainer label is a real <button>, so the keyboard reaches it and a
     screen reader announces it as a button. It looks like the text it
     replaces, so the page does not turn into a field of buttons. */
  .expl { background: none; border: 0; padding: 0; margin: 0; font: inherit; color: inherit;
    text-align: inherit; cursor: help; }
  .expl:hover { text-decoration: underline dotted var(--accent); }
  .expl:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 3px; }
  /* An explainer that is also a control keeps the control's look: the
     explainer's own rule resets every button's appearance. */
  .expl.ghost { background: none; border: 1px solid var(--border); color: var(--muted);
    border-radius: 6px; padding: 3px 10px; cursor: pointer; font-size: 12px; }
  .expl.ghost:hover { color: var(--text); border-color: var(--accent); text-decoration: none; }
  /* A heatmap dot is an explainer button: the dot itself stays the dot. */
  .expl-dot { display: inline-block; line-height: 0; }
  .expl-dot .d { margin-left: 5px; }
  .expl-dot:hover { text-decoration: none; }
  .expl-dot:hover .d { box-shadow: 0 0 0 2px var(--accent); }
  /* The hover tip. It takes pointer events so the pointer can travel from
     the label into the tip without the tip flickering away. */
  #issue-tip { position: fixed; z-index: 40; max-width: 320px; background: var(--panel2);
    border: 1px solid var(--accent); border-radius: 8px; padding: 7px 10px; font-size: 12.5px;
    color: var(--text); box-shadow: 0 6px 20px rgba(0,0,0,.5); }
  /* The click panel. It is fixed and sized in viewport units, so it cannot
     widen the page at 390px. */
  #issue-panel { position: fixed; z-index: 50; left: 50%; top: 50%; transform: translate(-50%, -50%);
    width: min(560px, calc(100vw - 24px)); max-height: 78vh; overflow-y: auto; background: var(--panel);
    border: 1px solid var(--accent); border-radius: 12px; padding: 14px 16px;
    box-shadow: 0 18px 50px rgba(0,0,0,.6); }
  #issue-panel .ip-head { display: flex; align-items: flex-start; gap: 10px; }
  #issue-panel .ip-label { flex: 1; font-family: var(--mono); font-size: 13px; color: var(--accent);
    overflow-wrap: anywhere; }
  #issue-panel .ip-close { background: none; border: 1px solid var(--border); color: var(--muted);
    border-radius: 6px; padding: 2px 9px; cursor: pointer; font-size: 13px; line-height: 1.3; }
  #issue-panel .ip-close:hover { color: var(--text); border-color: var(--accent); }
  #issue-panel .ip-body { margin-top: 9px; font-size: 13px; overflow-wrap: anywhere; }
  /* Screen-reader-only text: the tip of every key, so the explanation is
     available without a pointer. */
  .sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
    clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
  [hidden] { display: none !important; }

  /* -- the metrics view ---------------------------------------------------- */
  /* The tab strip sits below the header, not inside it. The header keeps its
     three buttons in one unwrappable container (PR #28); adding a fourth
     button there would either wrap or squeeze the existing ones. A separate
     row gives the metrics view a reachable tab without touching that
     layout. */
  .tabs { display: flex; gap: 4px; padding: 0 16px; background: var(--panel);
    border-bottom: 1px solid var(--border); overflow-x: auto; }
  .tabs .tab { padding: 7px 12px; color: var(--muted); font-size: 12.5px; white-space: nowrap;
    border-bottom: 2px solid transparent; }
  .tabs .tab:hover { color: var(--text); }
  .tabs .tab.active { color: var(--accent); border-bottom-color: var(--accent); }
  /* The metrics toolbar wraps instead of overflowing: a wide row of controls
     would push the page sideways, and the page must never scroll
     horizontally. */
  .mtools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
  .mtools label { color: var(--muted); font-size: 12px; }
  .mtools select, .mtools input[type="text"] { background: var(--panel2); color: var(--text);
    border: 1px solid var(--border); border-radius: 6px; padding: 4px 8px; font-size: 12.5px;
    font-family: inherit; max-width: 100%; }
  .mtools select { max-width: min(320px, 100%); }
  .mtools input[type="text"] { min-width: 180px; flex: 1 1 200px; }
  .mtools button.ghost { white-space: nowrap; }
  /* The explainer that names what the marker control records. It sits
     beside the button, because an explainer is a <button> and two nested
     buttons render as the inner one only. */
  .mtools .mlab { color: var(--muted); font-size: 11.5px; white-space: nowrap; }
  /* The marker's own line: the label the user typed plus the time the server
     stamped. It states in plain words that a marker is a declaration. */
  .mnote { color: var(--muted); font-size: 12px; line-height: 1.45; margin: 0 0 14px; }
  /* The scope line: history start, point count and what was left out. A short
     series must announce its own length, so a handful of dots cannot read as
     a trend. */
  .mscope { display: flex; flex-wrap: wrap; gap: 6px 18px; color: var(--muted); font-size: 12px;
    font-family: var(--mono); margin-bottom: 16px; }
  .mscope b { color: var(--text); font-weight: 600; }
  /* The charts sit in a responsive grid: two columns on a wide pane, one on a
     narrow one. The grid's minmax(0, 1fr) keeps a wide chart from pushing the
     pane wider than the viewport. */
  .mcharts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
    gap: 14px; }
  .mchart { background: var(--panel); border: 1px solid var(--border); border-radius: 10px;
    padding: 10px 12px 6px; min-width: 0; }
  .mchart .ct { font-size: 12.5px; color: var(--text); font-weight: 600; }
  .mchart .cs { color: var(--muted); font-size: 11.5px; margin-top: 2px; }
  /* The SVG scales with its box instead of a fixed width, so the chart fits a
     360px phone and a 1440px desktop without a horizontal scroll. */
  .mchart svg { width: 100%; height: auto; display: block; margin-top: 6px; }
  .mchart .axis { fill: var(--muted); font-size: 9.5px; font-family: var(--mono); }
  .mchart .grid { stroke: var(--border); stroke-width: 1; }
  /* The x-axis caption, below the SVG. It has to be HTML: the explainer
     is a <button>, and a button inside an SVG <text> is dropped by the
     browser, which would leave the chart without a label. The negative
     margin pulls it up into the space the SVG's bottom padding leaves. */
  .mchart .maxis { color: var(--muted); font-size: 10.5px; text-align: center;
    font-family: var(--mono); margin-top: -12px; }
  /* A session point: the accent colour is a plain session dot. */
  .mchart .pt { fill: var(--accent); }
  /* A muted point: an incomplete session, a start-time anomaly, or a session
     whose activity crosses the marker. Muted, not hidden: the session
     happened, it just cannot be counted. */
  .mchart .pt.muted { fill: #475569; }
  .mchart .pt.warn { fill: var(--amber); }
  .mchart .marker { stroke: var(--amber); stroke-width: 1.5; stroke-dasharray: 4 3; }
  .mchart .marker-label { fill: var(--amber); font-size: 9.5px; font-family: var(--mono); }
  /* A chart with nothing to draw says so in words. A flat zero line would
     read as "nothing was ever measured", which is a claim the data does not
     support. */
  .mchart .mempty { color: var(--muted); font-size: 11.5px; padding: 22px 0 26px; text-align: center; }
  /* The flame-style chart on the session page: one band per step. */
  .flame { margin-top: 6px; }
  .flame svg { width: 100%; height: auto; display: block; }
  .flame .band-cached { fill: #22d3ee; }
  .flame .band-input { fill: #818cf8; }
  .flame .band-output { fill: #fbbf24; }
  .flame .band-label { fill: var(--muted); font-size: 9px; font-family: var(--mono); }
  .flame .band-step { fill: var(--muted); font-size: 9.5px; font-family: var(--mono); }
  .flame .axis { fill: var(--muted); font-size: 9.5px; font-family: var(--mono); }
  .flame .grid { stroke: var(--border); stroke-width: 1; }
  /* The legend under the charts: which dot is which. */
  .mlegend { display: flex; flex-wrap: wrap; gap: 6px 16px; color: var(--muted);
    font-size: 11.5px; margin: 12px 0 4px; }
  .mlegend .k { display: inline-flex; align-items: center; gap: 6px; }
  .mlegend .sw { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .mlegend .sw.session { background: var(--accent); }
  .mlegend .sw.muted { background: #475569; }
  .mlegend .sw.warn { background: var(--amber); }
  /* The before/after card. The two cohorts sit side by side, each with its
     own session count, and the delta is a plain number: no arrow, no
     percentage badge, no colour that calls a difference an improvement. */
  .mcard { background: var(--panel); border: 1px solid var(--border); border-radius: 10px;
    padding: 12px 14px; margin-top: 16px; }
  .mcard .ch { font-size: 13px; font-weight: 600; margin-bottom: 2px; }
  .mcard .cs2 { color: var(--muted); font-size: 11.5px; }
  .mcohorts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
    gap: 12px; margin-top: 10px; }
  .mcohort { background: var(--panel2); border: 1px solid var(--border); border-radius: 8px;
    padding: 9px 11px; }
  .mcohort .cn { font-size: 11px; text-transform: uppercase; letter-spacing: .6px; color: var(--muted); }
  .mcohort .cc { font-family: var(--mono); font-size: 12px; color: var(--text); margin-top: 3px; }
  .mcohort table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 12px; }
  .mcohort td { padding: 2px 0; }
  .mcohort td.k { color: var(--muted); }
  .mcohort td.v { text-align: right; font-family: var(--mono); }
  .mdelta { margin-top: 12px; border-top: 1px solid var(--border); padding-top: 10px; }
  .mdelta .dr { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 12px; margin-top: 5px; }
  .mdelta .dr span.k { color: var(--muted); }
  .mdelta .dr span.v { font-family: var(--mono); color: var(--text); margin-left: 6px; }
  /* The "descriptive only" stamp. A difference is not a cause, and the card
     says so on its face. */
  .mstamp { display: inline-block; border: 1px solid var(--amber); color: var(--amber);
    border-radius: 5px; padding: 1px 7px; font-size: 11px; letter-spacing: .4px; }
  /* The marker list: every marker of the directory, newest last. */
  .mmarkers { margin-top: 16px; }
  .mmarkers table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .mmarkers th { color: var(--muted); text-align: left; font-weight: 500; padding: 5px 8px;
    border-bottom: 1px solid var(--border); }
  .mmarkers td { padding: 5px 8px; border-bottom: 1px solid var(--border); }
  .mmarkers td.mono { font-family: var(--mono); color: var(--muted); }
  /* The raw session points under the charts: a table of what the dots are,
     so a reader can check the numbers instead of trusting the picture. */
  .mpoints { margin-top: 16px; }
  .mpoints .tablewrap { margin-top: 6px; }
  table.mpt { width: 100%; min-width: max-content; border-collapse: collapse; font-size: 12px; }
  table.mpt th { color: var(--muted); text-align: right; font-weight: 500; padding: 5px 8px;
    border-bottom: 1px solid var(--border); }
  table.mpt th:first-child, table.mpt td:first-child { text-align: left; }
  table.mpt td { padding: 4px 8px; border-bottom: 1px solid var(--border); text-align: right;
    font-family: var(--mono); white-space: nowrap; }
  table.mpt td.left { text-align: left; font-family: inherit; white-space: normal; }
  table.mpt tr.excluded td { color: var(--muted); }
</style>
</head>
<body>
<header>
  <h1>▲ TokenTrail</h1>
  <span class="meta" id="meta"></span>
  <span class="actions">
    <button class="ghost" id="refresh">refresh</button>
    <button class="ghost" id="autoref">auto 5s: off</button>
    <button class="ghost" id="viewbtn">across sessions</button>
  </span>
</header>
<nav class="tabs" id="tabs" aria-label="dashboard views">
  <a class="tab" href="#" data-tab="session">session</a>
  <a class="tab" href="#" data-tab="overview">across sessions</a>
  <a class="tab" href="#" data-tab="metrics">Metrics</a>
</nav>
<div id="app">
  <div id="sidebar"><div class="empty">loading…</div></div>
  <div id="main"><div class="empty">select a session</div></div>
</div>
<div id="toast"></div>
<script>window.TT = __TT_ROUTES__;</script>
<script>
(function () {
  "use strict";
  var TT = window.TT || { session: "/session/", project: "/project/", overview: "/overview", metrics: "/metrics" };
  // The issue-explainer copy, embedded as JSON because the page is one
  // template string with an inline script and cannot import a module. The
  // source of truth is docs/issue-explainer-copy.md; the test asserts that
  // the sheet's copy map and this JSON parse to the same object.
  var ISSUES = ${JSON.stringify(ISSUE_COPY)};
  // Every key the page wires to a label. The three smell kinds are the
  // smell titles and the heatmap dots; the rest are named outright. The
  // metrics keys (rule_marker, cohort, first_observed) belong to the metrics
  // view: the marker control, the before/after card and the x-axis label.
  var ISSUE_KEYS = ["context_bomb", "thrash_loop", "cache_cliff", "tool_context_delta",
    "polluter", "wasted_burn", "aux_compaction", "subagent", "trap_cluster",
    "routing_price_note", "routing_context_note", "routing_attribution",
    "per_turn_attribution", "smell_heatmap", "context_blame",
    "nudge", "mutation", "git_roi", "compaction", "session_state", "empty_state",
    "rule_marker", "cohort", "first_observed", "granularity", "blame_share",
    "nudge_count", "reverted_burn", "trap_frequency", "spend_share",
    "flame_composition"];
  var state = { sessions: [], projects: [], selected: null, lastSession: null, data: null,
    timer: null, auto: false, view: "session", overview: null, project: null,
    metrics: null, metricsDirectory: null, metricsMarkerId: null,
    metricsGranularity: "session" };
  // How many tool calls one step draws before the rest are counted. A thrash
  // loop can issue hundreds of calls in one step: the tail is reported as
  // "+N more", never dropped without a count.
  var TOOLS_PER_STEP = 20;
  // How long the pointer has to rest on a label before the tip appears.
  var TIP_DELAY_MS = 220;
  // The width of a metrics chart's drawing area, in SVG user units. The SVG
  // scales to its box, so this is a drawing coordinate, not a pixel width.
  var CHART_W = 520, CHART_H = 160;
  // The margin inside a chart: room for the y-axis label on the left, the
  // first/last date under the axis, and the axis caption below the SVG.
  var CHART_PAD_L = 46, CHART_PAD_R = 10, CHART_PAD_T = 10, CHART_PAD_B = 30;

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

  // -- issue explainer -------------------------------------------------------
  // Every explainable label on the page is a real <button> with a
  // data-issue key. Hovering it shows the short tip; clicking it opens the
  // longer explanation in a panel. The panel closes with its button, with
  // Escape, and with a click outside it. A phone has no hover, so the click
  // is the primary path there.
  //
  // The markup is built by expl() below, so the page can be rendered from a
  // plain template string and still carry the copy.

  var tipEl = null, panelEl = null, tipTimer = null, tipTarget = null;
  var tipOver = false, panelOpen = false, lastFocused = null;

  /** The explainer button for a key, or the plain markup when the key has
   * no copy (a smell kind the sheet does not cover, for example).
   *
   * The heading argument is what the panel is titled with. It defaults to the
   * sheet's label, which is the canonical name of the concept; a label the
   * page fills in (a routing note carries the observed ratio) passes the text
   * the page actually shows instead. A sheet label that lists several
   * variants (the empty states) takes the text of the one that was clicked:
   * the panel is about that panel, not about the whole list. */
  function expl(key, html, heading) {
    if (!ISSUES[key]) return html;
    var label = ISSUES[key].label;
    var title = heading;
    if (title == null) title = label.indexOf(" / ") === -1 ? label : html.replace(/<[^>]*>/g, "");
    return '<button type="button" class="expl" data-issue="' + key + '" data-label="' +
      esc(title).replace(/"/g, "&quot;") +
      '" aria-haspopup="dialog" aria-describedby="issue-desc-' + key + '">' + html + '</button>';
  }

  function issueEl(node) {
    var el = node && node.closest ? node.closest("[data-issue]") : null;
    if (!el) return null;
    return ISSUES[el.getAttribute("data-issue")] ? el : null;
  }

  function hideTip() {
    if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
    tipTarget = null;
    if (tipEl) tipEl.hidden = true;
  }

  function showTip(el, x, y) {
    var entry = ISSUES[el.getAttribute("data-issue")];
    if (!entry) return;
    tipEl.textContent = entry.tooltip;
    tipEl.hidden = false;
    // Near the pointer, but kept inside the viewport: at 390px wide the tip
    // must not push the page sideways.
    var w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    var left = x + 14, top = y + 18;
    if (left + w > window.innerWidth - 8) left = Math.max(8, x - w - 14);
    if (top + h > window.innerHeight - 8) top = Math.max(8, y - h - 12);
    tipEl.style.left = left + "px";
    tipEl.style.top = top + "px";
  }

  function openPanel(el) {
    var entry = ISSUES[el.getAttribute("data-issue")];
    if (!entry) return;
    hideTip();
    // The panel is headed with the label the page shows. For a few keys the
    // sheet's label is a template (a routing note fills in the observed
    // ratio), so the button carries the visible text instead.
    panelEl.querySelector(".ip-label").textContent =
      el.getAttribute("data-label") || entry.label;
    panelEl.querySelector(".ip-body").textContent = entry.explain;
    panelEl.hidden = false;
    panelOpen = true;
    lastFocused = el;
    panelEl.querySelector(".ip-close").focus();
  }

  function closePanel() {
    if (!panelOpen) return;
    panelOpen = false;
    panelEl.hidden = true;
    // Give the keyboard back to the label that opened the panel.
    if (lastFocused && document.contains(lastFocused)) lastFocused.focus();
    lastFocused = null;
  }

  function initExplainer() {
    tipEl = document.createElement("div");
    tipEl.id = "issue-tip";
    tipEl.setAttribute("role", "tooltip");
    tipEl.hidden = true;
    document.body.appendChild(tipEl);

    panelEl = document.createElement("div");
    panelEl.id = "issue-panel";
    panelEl.setAttribute("role", "dialog");
    panelEl.setAttribute("aria-labelledby", "issue-panel-label");
    panelEl.hidden = true;
    panelEl.innerHTML = '<div class="ip-head"><span class="ip-label" id="issue-panel-label"></span>' +
      '<button type="button" class="ip-close" aria-label="close explanation">×</button></div>' +
      '<div class="ip-body"></div>';
    document.body.appendChild(panelEl);

    // The tip of every key, in screen-reader-only text: the explanation is
    // then available to a keyboard user, who never gets a hover.
    var sr = document.createElement("div");
    sr.className = "sr";
    Object.keys(ISSUES).forEach(function (key) {
      var span = document.createElement("span");
      span.id = "issue-desc-" + key;
      span.textContent = ISSUES[key].tooltip;
      sr.appendChild(span);
    });
    document.body.appendChild(sr);

    panelEl.querySelector(".ip-close").onclick = function () { closePanel(); };

    // Hover: the tip follows the pointer, but only after it rests on the
    // label for a moment. The tip takes pointer events, so the pointer can
    // travel from the label into the tip without the tip flickering away.
    document.addEventListener("mouseover", function (e) {
      var el = issueEl(e.target);
      if (!el) { if (!tipOver) hideTip(); return; }
      if (el === tipTarget) return;
      hideTip();
      tipTarget = el;
      var x = e.clientX, y = e.clientY;
      tipTimer = setTimeout(function () { tipTimer = null; showTip(el, x, y); }, TIP_DELAY_MS);
    });
    document.addEventListener("mouseout", function (e) {
      var el = issueEl(e.target);
      if (!el) return;
      // The pointer left the label. It goes on to the tip, back into the
      // label, or off the page: only the last one hides the tip.
      var to = e.relatedTarget;
      if (to && tipEl && (to === tipEl || tipEl.contains(to))) { tipOver = true; return; }
      if (to && el.contains(to)) return;
      if (to && issueEl(to) === el) return;
      if (tipOver) return;
      hideTip();
    });
    tipEl.addEventListener("mouseover", function () { tipOver = true; });
    tipEl.addEventListener("mouseout", function (e) {
      tipOver = false;
      // Back into the label the tip belongs to? It stays.
      var to = e.relatedTarget;
      if (to && tipTarget && tipTarget.contains(to)) return;
      hideTip();
    });

    // Click: the panel opens instead of the page navigating.
    document.addEventListener("click", function (e) {
      var el = issueEl(e.target);
      if (el) {
        e.preventDefault();
        e.stopPropagation();
        openPanel(el);
        return;
      }
      if (panelOpen && !panelEl.contains(e.target)) closePanel();
    });

    // Escape closes the panel, or the tip when no panel is open.
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" && e.key !== "Esc") return;
      if (panelOpen) { e.preventDefault(); closePanel(); }
      else hideTip();
    });

    // The tip is anchored to the pointer: it goes away when the page moves.
    window.addEventListener("scroll", hideTip, true);
    window.addEventListener("resize", hideTip);
  }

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
    if (p === TT.metrics) return { kind: "metrics" };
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

  /** Mark the tab strip: the current view's tab is the active one. */
  function markTab(view) {
    var tabs = $("tabs");
    if (!tabs) return;
    Array.prototype.forEach.call(tabs.querySelectorAll(".tab"), function (el) {
      el.classList.toggle("active", el.getAttribute("data-tab") === view);
    });
  }

  function applyRoute(route, opts) {
    opts = opts || {};
    if (route.kind === "overview") { showOverview(opts); return; }
    if (route.kind === "metrics") { showMetrics(opts); return; }
    if (route.kind === "project") { showProject(route.key, opts); return; }
    if (route.kind === "session") { select(route.id, opts); return; }
    // The root shows the newest session and rewrites the path to it, so the
    // dashboard always rests on a linkable page.
    if (state.sessions.length) select(state.sessions[0].sessionID, { history: opts.history, replace: true });
    else {
      state.view = "session";
      renderSidebar();
      $("main").innerHTML = '<div class="empty">' + expl("empty_state", "no traces yet — run an opencode session with the plugin loaded") + '</div>';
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
      $("sidebar").innerHTML = '<div class="empty">' + expl("empty_state", "no traces yet — run an opencode session with the plugin loaded") + '</div>';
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
    markTab("session");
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
    markTab("overview");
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
      markTab("session");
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
      (a.session.parentID ? '<span class="tag">' + expl("subagent", 'subagent of ' + esc(a.session.parentID.slice(0, 12)) + '…', 'subagent of ' + a.session.parentID.slice(0, 12) + '…') + '</span>' : '') +
      (t.revertedCost > 0 ? '<span class="tag" style="color:var(--red);border-color:#7f1d1d">contains reverted work</span>' : '') +
      (state.data.vcsFiles ? '<span class="tag">' + expl("git_roi", 'git: ' + state.data.vcsFiles.count + ' file(s) touched at run end', 'git: ' + state.data.vcsFiles.count + ' file(s) touched at run end') + '</span>' : '') +
      '</div>';
    html += '<div class="stats">' +
      stat("session cost", fmt$(t.cost + t.auxCost + t.compactionCost), "", "aux_compaction") +
      stat("steps", t.steps, "") +
      stat("prompt in", fmt(t.input + t.cached), "") +
      stat("cached", cachedPct + "%", "") +
      stat("output", fmt(t.output), "") +
      stat("reasoning", fmt(t.reasoning), "") +
      stat("aux + compaction", fmt$(t.auxCost + t.compactionCost), "", "aux_compaction") +
      stat("wasted burn", t.revertedCost > 0 ? fmt$(t.revertedCost) : "—", t.revertedCost > 0 ? "warn" : "", "wasted_burn") +
      '</div>';

    html += "<h2>Token Smells</h2>";
    if (!a.smells.length) html += '<div class="sub">' + expl("empty_state", "none detected — clean run") + '</div>';
    a.smells.forEach(function (s, i) {
      html += '<div class="smell ' + s.severity + '"><button class="fix" data-smell="' + i + '">patch AGENTS.md</button>' +
        '<div class="k">' + esc(s.kind) + ' · ' + esc(s.severity) + '</div>' +
        '<div class="ttl">' + expl(s.kind, esc(s.title)) + '</div>' +
        '<div class="det">' + esc(s.detail) + '</div></div>';
    });

    html += "<h2>" + expl("tool_context_delta", "Top Context Polluters — tool output × turns it lingers") + "</h2>";
    var poll = a.delta.polluters.slice(0, 12);
    if (!poll.length) html += '<div class="sub">' + expl("empty_state", "no sizable tool outputs") + '</div>';
    else {
      var max = poll[0].cumulativeTokens || 1;
      html += poll.map(function (d) {
        var pct = 100 * d.cumulativeTokens / max;
        var label = d.name + (d.inputSummary ? ": " + d.inputSummary : "");
        var est = 'est ' + fmt(d.outputTokens) + ' tokens × ' + d.lingerTurns + ' later steps';
        return '<div class="bar-row">' +
          '<div>' + esc(label.slice(0, 46)) + '<div class="sub">' + expl("polluter", est, est) + '</div></div>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + pct.toFixed(1) + '%"></div></div>' +
          '<div class="bar-num">' + fmt(d.cumulativeTokens) + ' tok' + (d.cumulativeCostUsd != null ? " · " + fmt$(d.cumulativeCostUsd) : '') + '</div></div>';
      }).join("");
    }

    html += "<h2>" + expl("context_blame", "Context Blame — last 9 steps") + "</h2>";
    var b = a.blame;
    if (!b || !b.items.length) html += '<div class="sub">' + expl("empty_state", "no carried tool outputs in the current window") + '</div>';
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

    html += "<h2>" + expl("nudge", "Live Nudges") + "</h2>";
    var nudges = (state.data.nudges || []);
    if (!nudges.length) html += '<div class="sub">' + expl("empty_state", "none — the agent stayed out of trouble (or nudges are disabled via options.nudges=false)") + '</div>';
    else {
      html += nudges.map(function (n) {
        var since = offset(a.session.timeCreated, n.time);
        return '<div class="smell ' + (n.removedAt ? 'medium' : 'high') + '" style="border-left-color:' + (n.removedAt ? 'var(--green)' : 'var(--amber)') + '">' +
          '<div class="k">' + esc(n.kind) + (since != null ? ' · +' + since + 's' : '') + (n.removedAt ? ' · cleared' : ' · active') + '</div>' +
          '<div class="det">' + esc(n.text) + '</div></div>';
      }).join("");
    }

    html += "<h2>" + expl("mutation", "Prompt Mutations") + "</h2>";
    var muts = (state.data.mutations || []);
    if (!muts.length) html += '<div class="sub">' + expl("empty_state", "no instruction/config/model/mcp changes recorded in this session") + '</div>';
    else {
      html += muts.slice(-12).map(function (m) {
        var since = offset(a.session.timeCreated, m.time);
        return '<div class="compaction" style="border-color:#155e75;color:var(--accent)">✎ ' + esc(m.kind) + (m.detail ? " · " + esc(m.detail) : "") + (since != null ? ' · +' + since + 's' : '') + '</div>';
      }).join(" ");
    }

    html += "<h2>" + expl("flame_composition", "Per-step token composition") + "</h2>";
    html += flameSvg(a);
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
    // The link to the metrics view: it navigates inside the one page, so the
    // click must not ask the browser for a fresh document.
    Array.prototype.forEach.call($("main").querySelectorAll("a[data-tab]"), function (el) {
      el.onclick = function (event) {
        event.preventDefault();
        if (el.getAttribute("data-tab") === "metrics") showMetrics({});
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

  function stat(l, v, cls, key) {
    var label = key ? expl(key, esc(l), esc(l)) : esc(l);
    return '<div class="stat ' + cls + '"><div class="l">' + label + '</div><div class="v">' + esc(v) + '</div></div>';
  }

  /**
   * The per-step token composition: one horizontal band per step.
   *
   * The band width is proportional to that step's tokens, and the band is
   * split into cached input, uncached input and output plus reasoning. A
   * reader sees how much of each prompt was reused from cache and where the
   * output spikes are.
   *
   * This is NOT a call-stack flame graph, and the copy says so: the bands
   * are steps in order, not nested frames.
   */
  function flameSvg(a) {
    var segs = a.delta.segments || [];
    var steps = [];
    segs.forEach(function (seg) {
      (seg.turns || []).forEach(function (t) { steps.push(t); });
    });
    if (!steps.length) {
      return '<div class="sub">' + expl("empty_state", "no steps recorded") + '</div>';
    }

    // The widths are proportional within the chart, so the largest step fills
    // the drawing area. A step with no recorded tokens gets a hairline: it
    // happened, it just used no tokens.
    var totals = steps.map(function (t) {
      var k = t.tokens || {};
      var cached = k.cacheRead || 0;
      var input = k.input || 0;
      var out = (k.output || 0) + (k.reasoning || 0);
      return { cached: cached, input: input, out: out, total: cached + input + out };
    });
    var maxTotal = totals.reduce(function (m, t) { return Math.max(m, t.total); }, 0);
    if (maxTotal <= 0) maxTotal = 1;

    var W = 520, PAD_L = 34, PAD_R = 8, PAD_T = 8, PAD_B = 22;
    var innerW = W - PAD_L - PAD_R;
    // The drawing area has a fixed height, and a session longer than the row
    // budget is drawn from its most recent steps.
    //
    // The cap is real: the row height is never floored, so the SVG cannot
    // grow with the step count. A 4,591-step session draws its last 200
    // steps and counts the rest, which is what the note under the chart and
    // the explainer say.
    var maxInnerH = 520;
    var maxRows = 200;
    var drawn = steps.length > maxRows ? steps.slice(steps.length - maxRows) : steps;
    var offset = steps.length - drawn.length;
    // The scale is over the drawn steps: the chart sizes the bands it draws.
    var drawnTotals = totals.slice(offset);
    var maxTotal = drawnTotals.reduce(function (m, t) { return Math.max(m, t.total); }, 0);
    if (maxTotal <= 0) maxTotal = 1;
    // The rows fill the fixed height, up to a readable row height. A short
    // session draws taller bands; a long one draws thin ones.
    var rowH = Math.min(11, maxInnerH / drawn.length);
    var innerH = drawn.length * rowH;
    var H = PAD_T + innerH + PAD_B;
    // The step numbers are only readable when the rows are tall enough; a
    // long session gets a label every tenth step instead.
    var labelEvery = rowH >= 6 ? 1 : (rowH >= 3 ? 5 : 10);

    var svg = '<div class="flame"><svg viewBox="0 0 ' + W + " " + H +
      '" role="img" aria-label="per-step token composition">';
    // The scale: the widest drawn step's token count, so the reader can size
    // the bands.
    svg += '<text class="axis" x="' + (PAD_L - 5) + '" y="' + (PAD_T + 7) + '" text-anchor="end">' +
      esc(fmt(maxTotal)) + '</text>';
    svg += '<text class="axis" x="' + (PAD_L - 5) + '" y="' + (PAD_T + innerH) + '" text-anchor="end">0</text>';
    svg += '<line class="grid" x1="' + PAD_L + '" y1="' + PAD_T + '" x2="' + PAD_L +
      '" y2="' + (PAD_T + innerH) + '"></line>';

    drawn.forEach(function (t, i) {
      var row = drawnTotals[i];
      var y = PAD_T + i * rowH;
      var h = Math.max(0.8, rowH - (rowH >= 4 ? 2 : 0.4));
      var w = (row.total / maxTotal) * innerW;
      var label = a.session.parentID ? (t.agent || "?") : String(offset + i + 1);
      var title = "step " + label + "\\n" + fmt(row.cached) + " cached input · " +
        fmt(row.input) + " uncached input · " + fmt(row.out) + " output+reasoning";

      // The three parts, in order, each proportional to its own count. A
      // part with no tokens takes no width at all.
      var parts = [
        { cls: "band-cached", v: row.cached, name: "cached input" },
        { cls: "band-input", v: row.input, name: "uncached input" },
        { cls: "band-output", v: row.out, name: "output + reasoning" }
      ];
      var x = PAD_L;
      var rects = "";
      parts.forEach(function (p) {
        if (p.v <= 0) return;
        var pw = (p.v / row.total) * w;
        rects += '<rect class="' + p.cls + '" x="' + x.toFixed(2) + '" y="' + y.toFixed(2) +
          '" width="' + pw.toFixed(2) + '" height="' + h.toFixed(2) + '"><title>' +
          esc(title + "\\n" + p.name) + '</title></rect>';
        x += pw;
      });
      if (!rects) {
        // No tokens at all: a hairline, so the step is still visible.
        rects = '<rect class="band-input" x="' + PAD_L + '" y="' + y.toFixed(2) +
          '" width="1" height="' + h.toFixed(2) + '" opacity="0.35"><title>' + esc(title) +
          '</title></rect>';
      }
      svg += rects;
      if (i % labelEvery === 0) {
        svg += '<text class="band-step" x="' + (PAD_L - 5) + '" y="' + (y + h - 1).toFixed(2) +
          '" text-anchor="end">' + esc(label) + '</text>';
      }
    });

    // The axis caption and the legend: what the three colours are.
    svg += '<text class="axis" x="' + PAD_L + '" y="' + (H - 6) + '" text-anchor="start">step</text>';
    svg += '<text class="axis" x="' + (PAD_L + innerW) + '" y="' + (H - 6) +
      '" text-anchor="end">band width = tokens</text>';
    svg += "</svg>";
    // The steps the chart leaves out are counted, never dropped silently.
    if (offset) {
      var note = "+" + fmt(offset) + " earlier step" + (offset === 1 ? "" : "s") +
        " not drawn: the chart shows the last " + fmt(drawn.length) + " of " +
        fmt(steps.length) + " steps.";
      svg += '<div class="sub" style="margin-top:4px">' +
        expl("flame_composition", note, note) + '</div>';
    }
    svg += '<div class="mlegend">' +
      '<span class="k"><span class="sw" style="background:#22d3ee"></span>cached input</span>' +
      '<span class="k"><span class="sw" style="background:#818cf8"></span>uncached input</span>' +
      '<span class="k"><span class="sw" style="background:#fbbf24"></span>output + reasoning</span>' +
      '<span class="k">one band per step, in order — not a call stack</span>' +
      '</div>';
    svg += "</div>";
    return svg;
  }

  function waterfall(a) {
    var segs = a.delta.segments || [];
    if (!segs.length) return '<div class="sub">' + expl("empty_state", "no steps recorded") + '</div>';
    // Built once per render: rebuilding it inside the per-turn loop made the
    // render O(turns x tools x deltas).
    var deltas = {};
    (a.delta.deltas || []).forEach(function (d) { deltas[d.toolID] = d; });
    var html = "";
    segs.forEach(function (seg, si) {
      if (si > 0) html += '<div class="compaction">' + expl("compaction", "⇠ compaction — history rewritten, delta resets here") + '</div>';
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
          // The signature spans the step and model columns: it needs room of
          // its own, and the step column stays narrow when it does not share
          // one with the signature.
          html += '<tr class="tool"><td class="left sig" colspan="2"><span class="dot ' + (c.status === "success" ? "ok" : c.status === "failed" ? "err" : "run") + '"></span>' + esc(c.name) +
            ' <span class="dim">' + esc(c.inputSummary || "") + '</span></td>' +
            '<td class="dim">est out: ' + est + '</td><td colspan="3" class="dim">' + esc(cum) + '</td><td colspan="2"></td></tr>';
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

  // -- the metrics view -----------------------------------------------------
  // The session series of one project directory: one dot per session, ordered
  // and labelled by "first observed activity", with the rule markers the user
  // declared over it.
  //
  // The rules this view must not break (docs/proposal-metrics-over-time.md,
  // section "UI" and the "First user-visible slice risk" note):
  //   - no trend arrow, no percentage-change badge, no causal claim
  //   - one dot per session, raw: a short series must not look like a trend
  //   - a start-time anomaly is a muted warning, and it is left out of the
  //     marker cohorts
  //   - a session with no turns stays visible, but its token measures are
  //     unavailable, not zero
  //   - a session whose activity crosses the marker is a muted point, and it
  //     belongs to neither cohort
  //   - the x-axis reads "first observed activity", never "session start"
  //   - daily and weekly granularity are not accepted: the API answers 400

  /** A short date for a timestamp: "Dec 6" or "Dec 6 14:03". */
  function stamp(ts) {
    if (!ts) return "—";
    var d = new Date(ts);
    var day = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    var time = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
    return day + " " + time;
  }

  /** The date a session was first observed, without the time of day. */
  function dayStamp(ts) {
    if (!ts) return "—";
    return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }

  /**
   * The UTC date a bucket key names, as "Dec 6".
   *
   * A bucket is a UTC day or week, and its key is that date: "2026-12-06".
   * The key is printed as a UTC date on purpose. Rendering the bucket's start
   * in the reader's own timezone would print midnight UTC as the day before,
   * so the axis would disagree with the bucket table right below it.
   */
  function utcDayLabel(key) {
    if (!key) return "—";
    var d = new Date(key + "T00:00:00Z");
    if (isNaN(d.getTime())) return key;
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  }

  /**
   * The date an axis label names.
   *
   * A bucket prints its own UTC date. A session prints the local date of the
   * moment it was first observed, which is a real instant and not a bucket
   * edge.
   */
  function axisDate(point) {
    if (!point) return "—";
    if (point.bucketKey) return utcDayLabel(point.bucketKey);
    return dayStamp(point.firstObservedAt);
  }

  /**
   * The measure of one plot point for one chart, or null when the measure is
   * unavailable. A null is drawn as a missing point, never as a zero: a
   * session with no turns used no tokens, it has no token denominator.
   *
   * A plot point is either a session point or a day/week bucket. The two
   * carry the same measures under different names, so the reader sees one
   * chart shape at every granularity.
   */
  function chartValue(point, kind) {
    var m = point.metrics;
    if (!m) return null;
    if (kind === "cost") {
      // A bucket's cost is a mean over the sessions whose cost is resolved;
      // a session's cost is its own total.
      return m.meanTotalCost != null ? m.meanTotalCost : m.totalCost;
    }
    if (kind === "tokens") {
      var t = m.tokens || {};
      // The complete total needs every turn's cache-write value. When one is
      // missing the chart falls back to the column-backed subtotal.
      return t.totalTurnTokens != null ? t.totalTurnTokens : t.columnBackedTurnTokens;
    }
    if (kind === "ratio") return m.cachedInputRatio;
    if (kind === "bombs") return m.smells ? m.smells.contextBombs : null;
    if (kind === "thrash") return m.smells ? m.smells.thrashLoops : null;
    if (kind === "cliffs") return m.smells ? m.smells.cacheCliffs : null;
    if (kind === "blame") return m.blame ? m.blame.topOriginShare : null;
    // The nudge count is unavailable when nudges were disabled, mixed or
    // unknown: an empty nudge table then means "nudges were off", not
    // "the agent never needed one".
    if (kind === "nudges") {
      var n = m.nudges;
      return n && n.enabled === true && n.count != null ? n.count : null;
    }
    // The reverted cost is unavailable until a revert row exists in scope.
    if (kind === "reverts") {
      var r = m.reverts;
      return r && r.count > 0 && r.wastedCost != null ? r.wastedCost : null;
    }
    return null;
  }

  /** Is the measure of this chart unavailable for this point? */
  function chartUnavailable(point, kind) {
    if (kind === "tokens") {
      var t = point.metrics && point.metrics.tokens;
      // No turns: no denominator at all.
      if (!t || t.columnBackedTurnTokens == null) return true;
      // A turn's cache-write value is missing: the complete total is
      // unavailable, so the chart shows the column-backed subtotal.
      return false;
    }
    // Every other measure: unavailable means the chart draws an open ring.
    return chartValue(point, kind) == null;
  }

  /**
   * One inline SVG chart: a dot per plot point.
   *
   * The x-axis is "first observed activity". The y-axis is the measure. There
   * is no line between the points and no arrow: the dots are the data, and a
   * connected line would draw a trend the sample cannot support.
   *
   * At session granularity the axis is an ordered list of sessions, one slot
   * each. At day or week granularity it is a real date axis: the buckets are
   * days or weeks in UTC, and their distance on the axis is their distance
   * in time.
   */
  function chartSvg(points, kind, opts) {
    opts = opts || {};
    var markerAt = opts.markerAt != null ? opts.markerAt : null;
    // A day or week bucket carries its own start; a session carries the
    // moment it was first observed.
    var timeAxis = opts.timeAxis === true;
    var innerW = CHART_W - CHART_PAD_L - CHART_PAD_R;
    var innerH = CHART_H - CHART_PAD_T - CHART_PAD_B;

    // The scale is over the points that have a value. A point without one
    // (no turns, no denominator) is drawn on the baseline as "unavailable",
    // not at zero.
    var values = [];
    points.forEach(function (p) {
      var v = chartValue(p, kind);
      if (v != null && isFinite(v)) values.push(v);
    });
    var dataMax = values.length ? Math.max.apply(null, values) : 1;
    var dataMin = values.length ? Math.min.apply(null, values) : 0;
    // A measure whose values all sit in a narrow band gets a scale of that
    // band, so the dots do not collapse onto one line. Both ends of the
    // scale are labelled with the real numbers, so the reader sees how
    // narrow the band is. The band has to sit above zero: a scale that
    // started below zero would put a zero value off the chart.
    var band = dataMax > 0 ? (dataMax - dataMin) / dataMax : 1;
    var zoom = values.length > 1 && band < 0.25 && dataMin > 0;
    var max = dataMax;
    var min = zoom ? Math.max(0, dataMin - (dataMax - dataMin) * 0.15) : 0;
    if (max === min) { max = min + 1; }

    /** The moment a point sits at: the bucket's start, or the observation. */
    function timeOf(p) {
      return p.bucketStart != null ? p.bucketStart : p.firstObservedAt;
    }
    var first = points.length ? timeOf(points[0]) : 0;
    var last = points.length ? timeOf(points[points.length - 1]) : 0;

    // The ordered axis gives each session its own slot: the stored history
    // spans a day or two, so a time-proportional axis would stack every dot
    // on the same pixel and hide the sessions it is supposed to show. The
    // dates under the axis say when they were first observed.
    //
    // The date axis is proportional: a day or week bucket is a real interval
    // in time, and a gap in the history must look like a gap.
    var step = points.length > 1 ? innerW / (points.length - 1) : 0;
    var span = last - first;
    function xOfIndex(i) {
      if (points.length <= 1) return CHART_PAD_L + innerW / 2;
      if (timeAxis) {
        if (span <= 0) return CHART_PAD_L + innerW / 2;
        return CHART_PAD_L + (innerW * (timeOf(points[i]) - first)) / span;
      }
      return CHART_PAD_L + step * i;
    }
    /** Where a timestamp falls on the axis. */
    function xOf(ts) {
      if (points.length <= 1) return CHART_PAD_L + innerW / 2;
      if (timeAxis) {
        if (span <= 0) return CHART_PAD_L + innerW / 2;
        var tx = CHART_PAD_L + (innerW * (ts - first)) / span;
        if (tx < CHART_PAD_L) tx = CHART_PAD_L;
        if (tx > CHART_PAD_L + innerW) tx = CHART_PAD_L + innerW;
        return tx;
      }
      // The marker sits between the sessions before it and after it.
      for (var i = 0; i < points.length; i++) {
        var p = points[i];
        if (!p) continue;
        if (ts < p.firstObservedAt) {
          var before = i === 0 ? CHART_PAD_L - step / 2 : CHART_PAD_L + step * (i - 1);
          var here = CHART_PAD_L + step * i;
          return (before + here) / 2;
        }
      }
      return CHART_PAD_L + innerW;
    }
    function yOf(v) {
      return CHART_PAD_T + innerH - (innerH * (v - min)) / (max - min);
    }

    var svg = '<svg viewBox="0 0 ' + CHART_W + " " + CHART_H + '" role="img" aria-label="' +
      esc(opts.ariaLabel || opts.title || "chart") + '">';

    // The grid and the two axis labels: the maximum and the minimum of the
    // measure, so the scale is readable without hovering.
    svg += '<line class="grid" x1="' + CHART_PAD_L + '" y1="' + CHART_PAD_T + '" x2="' + CHART_PAD_L +
      '" y2="' + (CHART_PAD_T + innerH) + '"></line>';
    svg += '<line class="grid" x1="' + CHART_PAD_L + '" y1="' + (CHART_PAD_T + innerH) + '" x2="' +
      (CHART_PAD_L + innerW) + '" y2="' + (CHART_PAD_T + innerH) + '"></line>';
    svg += '<text class="axis" x="' + (CHART_PAD_L - 6) + '" y="' + (CHART_PAD_T + 4) +
      '" text-anchor="end">' + esc(opts.formatMax != null ? opts.formatMax(max) : fmt(max)) + '</text>';
    svg += '<text class="axis" x="' + (CHART_PAD_L - 6) + '" y="' + (CHART_PAD_T + innerH) +
      '" text-anchor="end">' + esc(opts.formatMax != null ? opts.formatMax(min) : fmt(min)) + '</text>';
    // A zoomed scale says so: the reader must not mistake a narrow band for
    // the whole range. It sits under the top scale label, so the two do not
    // collide.
    if (zoom) {
      svg += '<text class="axis" x="' + (CHART_PAD_L + innerW - 2) + '" y="' + (CHART_PAD_T + 18) +
        '" text-anchor="end">scale zoomed</text>';
    }

    // The date of the first and the last point, under their own slots.
    // The axis caption itself ("first observed activity") is HTML below the
    // SVG: an explainer is a <button>, and a button cannot live inside an
    // SVG <text> — the browser drops it and the label disappears.
    if (points.length) {
      // The label names the point's own date: a bucket's UTC date, or the
      // local date of a session's first-observed moment.
      svg += '<text class="axis" x="' + CHART_PAD_L + '" y="' + (CHART_H - 6) + '" text-anchor="start">' +
        esc(axisDate(points[0])) + '</text>';
      svg += '<text class="axis" x="' + (CHART_PAD_L + innerW) + '" y="' + (CHART_H - 6) +
        '" text-anchor="end">' + esc(axisDate(points[points.length - 1])) + '</text>';
    }

    // The marker line: the user's declared boundary, drawn where it falls.
    if (markerAt != null && points.length) {
      var mx = xOf(markerAt);
      if (mx >= CHART_PAD_L - 1 && mx <= CHART_PAD_L + innerW + 1) {
        svg += '<line class="marker" x1="' + mx + '" y1="' + (CHART_PAD_T - 2) + '" x2="' + mx +
          '" y2="' + (CHART_PAD_T + innerH) + '"></line>';
        // The label sits at the foot of the line, so it cannot collide with
        // the scale's top label.
        svg += '<text class="marker-label" x="' + mx + '" y="' + (CHART_PAD_T + innerH - 4) +
          '" text-anchor="middle">marker</text>';
      }
    }

    // The dots. Each point gets its own slot on the ordered axis, or its own
    // position on the date axis.
    points.forEach(function (p, i) {
      var v = chartValue(p, kind);
      var x = xOfIndex(i);
      var cls = "pt";
      if (opts.muted && opts.muted(p)) cls += " muted";
      else if (p.startTimeAnomaly) cls += " warn";
      var title = (p.sessionID || p.bucketKey || "") + "\\n" + stamp(timeOf(p)) +
        "\\n" + (v == null ? "unavailable" : (opts.formatValue ? opts.formatValue(v) : String(v)));
      if (v == null) {
        // No value: an open ring on the baseline. It says "not measured",
        // which a filled dot at zero would not.
        svg += '<circle class="' + cls + '" cx="' + x + '" cy="' + (CHART_PAD_T + innerH) +
          '" r="3" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.55"><title>' +
          esc(title) + '</title></circle>';
        return;
      }
      svg += '<circle class="' + cls + '" cx="' + x + '" cy="' + yOf(v) + '" r="4"><title>' +
        esc(title) + '</title></circle>';
    });

    svg += "</svg>";
    return svg;
  }

  /**
   * The charts the metrics view ships, in the order the proposal lists them.
   *
   * Each chart has a title for session granularity and one for the day and
   * week buckets, so a reader never has to check the granularity control to
   * know what a point means.
   */
  var METRIC_CHARTS = [
    { kind: "cost", title: "Total cost per session", bucketTitle: "Mean cost per bucket",
      sub: "turn + compaction + auxiliary cost", issue: null },
    { kind: "tokens", title: "Turn tokens per session", bucketTitle: "Turn tokens per bucket",
      sub: "input + cached + output + reasoning", issue: null },
    { kind: "ratio", title: "Cached-input ratio", bucketTitle: "Cached-input ratio per bucket",
      sub: "cached / (input + cached), from the summed input", issue: null },
    { kind: "bombs", title: "Context bombs per session", bucketTitle: "Context bombs per bucket",
      sub: "large tool outputs", issue: null },
    { kind: "thrash", title: "Thrash loops per session", bucketTitle: "Thrash loops per bucket",
      sub: "repeated or failed shell calls", issue: null },
    { kind: "cliffs", title: "Cache cliffs per session", bucketTitle: "Cache cliffs per bucket",
      sub: "sharp drops in cached input", issue: null },
    { kind: "blame", title: "Top-origin share of billed input", bucketTitle: "Top-origin share per bucket",
      sub: "estimate over the last 9 steps of the current context segment",
      issue: "blame_share", aria: "top-origin share of billed input" },
    { kind: "nudges", title: "Nudge count", bucketTitle: "Nudge count per bucket",
      sub: "live nudges recorded; unavailable when nudges were off or unknown",
      issue: "nudge_count", aria: "nudge count" },
    { kind: "reverts", title: "Reverted / wasted burn", bucketTitle: "Reverted burn per bucket",
      sub: "turn cost after a committed revert rolled the history back",
      issue: "reverted_burn", aria: "reverted burn" }
  ];

  /** The number a chart's value is drawn with. */
  function chartFormat(kind) {
    if (kind === "cost") return function (v) { return fmt$(v); };
    if (kind === "ratio") return function (v) { return (v * 100).toFixed(1) + "%"; };
    if (kind === "tokens") return function (v) { return fmt(v) + " tok"; };
    // The blame share is a fraction of the window's billed input.
    if (kind === "blame") return function (v) { return (v * 100).toFixed(1) + "%"; };
    return function (v) { return String(v); };
  }

  /**
   * Which sessions belong to the marker cohorts, and which are muted.
   *
   * A session is excluded from both cohorts when its activity crosses the
   * marker, or when its first turn predates the stored observation time. The
   * server computes the same cohorts for the comparison card; this mirrors
   * that rule so the chart's colours and the card's counts agree.
   */
  function cohortOf(point, markerAt) {
    if (markerAt == null) return null;
    if (point.startTimeAnomaly) return "excluded";
    if (point.firstObservedAt < markerAt) {
      if (point.lastActivityAt >= markerAt) return "excluded";
      return "before";
    }
    if (point.lastActivityAt >= markerAt) {
      // The activity crosses the marker when the session started before it
      // and ended after it. A session that started after the marker cannot
      // cross it backwards.
      return "after";
    }
    return "after";
  }

  /** The metrics view: load the series of the selected directory and draw it. */
  function showMetrics(opts) {
    opts = opts || {};
    state.view = "metrics";
    state.selected = null;
    state.project = null;
    $("viewbtn").textContent = "back to session";
    markTab("metrics");
    renderSidebar();
    loadMetrics();
    if (opts.history !== false) navigate(TT.metrics, opts.replace === true);
  }

  /** The directories the metrics view can show, from the project list. */
  function metricsDirectories() {
    var dirs = [];
    state.projects.forEach(function (p) {
      if (p && p.directory && dirs.indexOf(p.directory) === -1) dirs.push(p.directory);
    });
    // A session's directory is the raw sessions.directory the API wants.
    // The project list carries it; a session without one has no directory.
    state.sessions.forEach(function (s) {
      if (s && s.directory && dirs.indexOf(s.directory) === -1) dirs.push(s.directory);
    });
    return dirs;
  }

  function loadMetrics() {
    $("main").innerHTML = '<div class="empty">loading metrics…</div>';
    var dirs = metricsDirectories();
    var directory = state.metricsDirectory;
    if (directory && dirs.indexOf(directory) === -1) directory = null;
    if (!directory && dirs.length) directory = dirs[0];
    state.metricsDirectory = directory;

    // The project list is needed for the directory picker. It is fetched
    // once and the series is fetched after, so the picker lists every
    // directory the API would accept.
    var projectsReady = state.projects.length
      ? Promise.resolve(state.projects)
      : api("/api/projects").then(function (d) {
        state.projects = (d && d.projects) || [];
        return state.projects;
      }).catch(function () { state.projects = []; return state.projects; });

    projectsReady.then(function () {
      if (!state.metricsDirectory) {
        $("main").innerHTML = '<div class="empty">no project directory with recorded sessions yet</div>';
        return;
      }
      var url = "/api/metrics?directory=" + encodeURIComponent(state.metricsDirectory) +
        "&granularity=" + encodeURIComponent(state.metricsGranularity);
      if (state.metricsMarkerId) url += "&markerId=" + encodeURIComponent(state.metricsMarkerId);
      return api(url).then(function (d) {
        if (d && d.error) {
          $("main").innerHTML = '<div class="empty">' + esc(d.error) + '</div>';
          return;
        }
        state.metrics = d;
        renderMetrics();
      });
    }).catch(function (err) {
      $("main").innerHTML = '<div class="empty">could not load metrics: ' +
        esc(err && err.message ? err.message : String(err)) + '</div>';
    });
  }

  /**
   * A mean of a count, printed with two decimals.
   *
   * The mean of small whole numbers is a fraction, and the raw float reads
   * as noise: 4.461538461538462 says less than 4.46.
   */
  function meanBombs(value) {
    return String(Math.round(value * 100) / 100);
  }

  /** The before/after card for the selected marker. */
  function renderComparison(c, marker) {
    if (!c) {
      return '<div class="mcard"><div class="ch">' +
        expl("cohort", "Before / after") + '</div>' +
        '<div class="cs2">Pick a rule marker below to compare the sessions on either side of it.</div></div>';
    }
    var html = '<div class="mcard">' +
      '<div class="ch">' + expl("cohort", "Before / after") + ' — ' +
      esc(marker ? marker.ruleLabel : c.markerID) + '</div>' +
      '<div class="cs2"><span class="mstamp">descriptive only</span> A difference between the two ' +
      'means is a description of these sessions, not evidence that the rule caused it.</div>';

    function cohort(name, co) {
      if (!co) {
        return '<div class="mcohort"><div class="cn">' + name + '</div>' +
          '<div class="cc">no sessions</div></div>';
      }
      var cost = co.meanTotalCost || { value: null, sessions: 0 };
      var bombs = co.meanContextBombs || { value: null, sessions: 0 };
      return '<div class="mcohort"><div class="cn">' + name + '</div>' +
        '<div class="cc">' + co.sessions + ' session' + (co.sessions === 1 ? "" : "s") + '</div>' +
        '<table><tr><td class="k">mean total cost</td><td class="v">' +
        (cost.value == null ? "—" : fmt$(cost.value)) +
        (cost.sessions ? ' <span class="sub">(' + cost.sessions + ')</span>' : "") + '</td></tr>' +
        '<tr><td class="k">mean context bombs</td><td class="v">' +
        (bombs.value == null ? "—" : meanBombs(bombs.value)) +
        (bombs.sessions ? ' <span class="sub">(' + bombs.sessions + ')</span>' : "") + '</td></tr>' +
        (co.excludedCostSessions
          ? '<tr><td class="k">excluded (cost unresolved)</td><td class="v">' + co.excludedCostSessions + '</td></tr>'
          : "") +
        '</table></div>';
    }

    html += '<div class="mcohorts">' + cohort("before", c.before) + cohort("after", c.after) + '</div>';

    var d = c.deltaAfterMinusBefore || {};
    html += '<div class="mdelta"><div class="cs2">after minus before</div><div class="dr">' +
      '<span><span class="k">total cost</span><span class="v">' +
      (d.totalCost == null ? "—" : fmt$(d.totalCost)) + '</span></span>' +
      '<span><span class="k">context bombs</span><span class="v">' +
      (d.contextBombs == null ? "—" : meanBombs(d.contextBombs)) + '</span></span>' +
      '</div>';
    if (c.excludedMixedSessions) {
      html += '<div class="cs2" style="margin-top:6px">' + c.excludedMixedSessions +
        ' session' + (c.excludedMixedSessions === 1 ? "" : "s") +
        ' excluded: the activity crosses the marker.</div>';
    }
    if (c.excludedStartTimeAnomalies) {
      // This count covers the sessions inside this marker's own windows,
      // which is the same set the cohorts above were drawn from.
      html += '<div class="cs2">' + c.excludedStartTimeAnomalies +
        ' session' + (c.excludedStartTimeAnomalies === 1 ? "" : "s") +
        ' excluded: the first turn predates the first observation.</div>';
    }
    html += '</div></div>';
    return html;
  }

  /**
   * The per-turn spend series of the whole project.
   *
   * Each point's metrics.spendByPair lists the agent/provider/model pairs
   * that session's turns ran on, with each pair's share of that session's
   * turn cost. This sums the pairs across the project's sessions, so the
   * total is the project's turn cost and each row's share is of that total.
   *
   * This is a different attribution from the across-sessions routing table,
   * which bills a whole session to the pair of its latest turn. The labels
   * say which is which.
   */
  function renderPerTurnSpend(points) {
    var groups = {};
    var order = [];
    points.forEach(function (p) {
      var pairs = (p.metrics && p.metrics.spendByPair) || [];
      pairs.forEach(function (pair) {
        var key = pair.agent + "|" + pair.providerID + "|" + pair.modelID;
        var g = groups[key];
        if (!g) {
          g = { agent: pair.agent, providerID: pair.providerID, modelID: pair.modelID,
            turnCost: 0, sessions: 0, sessionIDs: {} };
          groups[key] = g;
          order.push(g);
        }
        g.turnCost += pair.turnCost || 0;
        // The session ids travel with the pair row, so a bucket counts the
        // distinct sessions of the sessions it holds.
        var ids = pair.sessionIDs || (p.sessionID ? [p.sessionID] : []);
        ids.forEach(function (id) { g.sessionIDs[id] = true; });
      });
    });
    order.forEach(function (g) { g.sessions = Object.keys(g.sessionIDs).length; });
    var total = order.reduce(function (sum, g) { return sum + g.turnCost; }, 0);
    order.sort(function (a, b) { return b.turnCost - a.turnCost; });
    if (!order.length) return "";

    var html = '<h2>' + expl("per_turn_attribution", "Per-turn spend by pair") + '</h2>';
    html += '<div class="sub">Each turn’s own cost, billed to the agent, provider and model it ' +
      'ran on. A session that switched models appears on more than one row. The across-sessions ' +
      'routing table bills a whole session to its latest turn’s pair instead.</div>';
    html += '<div class="tablewrap"><table class="gridt"><tr><th>agent</th><th>model</th>' +
      '<th>sessions</th><th>turn cost</th><th>share</th></tr>' +
      order.map(function (g) {
        return '<tr><td class="soft">' + esc(g.agent) + '</td><td>' + esc(g.modelID) + '</td>' +
          '<td>' + g.sessions + '</td><td>' + fmt$(g.turnCost) + '</td>' +
          '<td>' + (total > 0 ? (100 * g.turnCost / total).toFixed(1) + "%" : "—") + '</td></tr>';
      }).join("") + "</table></div>";
    return html;
  }

  /**
   * The recurring-trap frequency of the scope: one row per trap signature,
   * with the number of distinct sessions and the number of findings.
   *
   * The two numbers answer different questions: one session can hit the same
   * signature many times, and every cache cliff shares one signature, so a
   * large finding count on that row can still be a single kind of problem.
   */
  function renderTrapFrequency(points) {
    var groups = {};
    var order = [];
    points.forEach(function (p) {
      var traps = (p.metrics && p.metrics.traps) || [];
      traps.forEach(function (t) {
        var key = t.kind + "|" + t.signature;
        var g = groups[key];
        if (!g) {
          g = { kind: t.kind, signature: t.signature, occurrences: 0,
            sessions: 0, sessionIDs: {} };
          groups[key] = g;
          order.push(g);
        }
        g.occurrences += t.occurrences || 0;
        // A bucket counts its own sessions; the session count of a session
        // point is the one session it holds.
        var ids = t.sessionIDs || (p.sessionID ? [p.sessionID] : []);
        ids.forEach(function (id) { g.sessionIDs[id] = true; });
      });
    });
    order.forEach(function (g) { g.sessions = Object.keys(g.sessionIDs).length; });
    order.sort(function (a, b) {
      return b.occurrences - a.occurrences || b.sessions - a.sessions;
    });
    if (!order.length) {
      return '<h2>' + expl("trap_frequency", "Recurring-trap frequency") + '</h2>' +
        '<div class="sub">' + expl("empty_state", "no repeated habits yet") + '</div>';
    }

    var html = '<h2>' + expl("trap_frequency", "Recurring-trap frequency") + '</h2>';
    html += '<div class="sub">One row per recorded signature: how many distinct sessions hit it, ' +
      'and how many findings it produced. Every cache cliff shares one signature, so a high finding ' +
      'count on that row can still be one kind of problem.</div>';
    html += '<div class="tablewrap"><table class="gridt"><tr><th>kind</th><th>signature</th>' +
      '<th>sessions</th><th>findings</th></tr>' +
      order.map(function (g) {
        return '<tr><td class="soft">' + esc(g.kind) + '</td><td class="wrap">' + esc(g.signature) + '</td>' +
          '<td>' + g.sessions + '</td><td>' + g.occurrences + '</td></tr>';
      }).join("") + "</table></div>";
    return html;
  }

  /**
   * The spend share of the scope, per agent/provider/model pair.
   *
   * This is the per-turn attribution: each turn's own cost is billed to the
   * pair that turn ran on, so a session that switched models appears on more
   * than one row. The across-sessions routing table is the other attribution
   * and bills a whole session to the pair of its latest turn.
   */
  function renderSpendShare(points) {
    var groups = {};
    var order = [];
    points.forEach(function (p) {
      var pairs = (p.metrics && p.metrics.spendByPair) || [];
      pairs.forEach(function (pair) {
        var key = pair.agent + "|" + pair.providerID + "|" + pair.modelID;
        var g = groups[key];
        if (!g) {
          g = { agent: pair.agent, providerID: pair.providerID, modelID: pair.modelID,
            turnCost: 0, sessions: 0, sessionIDs: {} };
          groups[key] = g;
          order.push(g);
        }
        g.turnCost += pair.turnCost || 0;
        var ids = pair.sessionIDs || (p.sessionID ? [p.sessionID] : []);
        ids.forEach(function (id) { g.sessionIDs[id] = true; });
      });
    });
    order.forEach(function (g) { g.sessions = Object.keys(g.sessionIDs).length; });
    var total = order.reduce(function (sum, g) { return sum + g.turnCost; }, 0);
    order.sort(function (a, b) { return b.turnCost - a.turnCost; });
    if (!order.length) {
      return '<h2>' + expl("spend_share", "Spend share by agent/model pair") + '</h2>' +
        '<div class="sub">' + expl("empty_state", "no per-turn spend recorded yet") + '</div>';
    }

    var html = '<h2>' + expl("spend_share", "Spend share by agent/model pair") + '</h2>';
    html += '<div class="sub">Each turn’s own cost, billed to the agent, provider and model it ran on, ' +
      'as a share of this scope’s turn cost. A session that switched models appears on more than one ' +
      'row. The across-sessions routing table bills a whole session to its latest turn’s pair instead.</div>';
    html += '<div class="tablewrap"><table class="gridt"><tr><th>agent</th><th>model</th>' +
      '<th>sessions</th><th>turn cost</th><th>share</th></tr>' +
      order.map(function (g) {
        return '<tr><td class="soft">' + esc(g.agent) + '</td><td>' + esc(g.modelID) + '</td>' +
          '<td>' + g.sessions + '</td><td>' + fmt$(g.turnCost) + '</td>' +
          '<td>' + (total > 0 ? (100 * g.turnCost / total).toFixed(1) + "%" : "—") + '</td></tr>';
      }).join("") + "</table></div>";
    return html;
  }

  /** The raw points under the charts: what the dots are, in numbers. */
  function renderPointsTable(points, markerAt) {
    if (!points.length) return "";
    var html = '<h2>Session points</h2><div class="tablewrap"><table class="mpt">' +
      '<tr><th>session</th><th>first observed</th><th>cost</th><th>turn tokens</th>' +
      '<th>cached</th><th>bombs</th><th>turns</th><th>state</th></tr>';
    points.forEach(function (p) {
      var m = p.metrics || {};
      var t = m.tokens || {};
      var tokens = t.totalTurnTokens != null
        ? fmt(t.totalTurnTokens)
        : (t.columnBackedTurnTokens != null
          ? fmt(t.columnBackedTurnTokens) + " +" + t.cacheWriteMissingTurns + " missing"
          : "—");
      var state = "";
      var cls = "";
      if (!p.complete) { state = "incomplete"; cls = "excluded"; }
      else if (p.startTimeAnomaly) { state = "start-time anomaly"; cls = "excluded"; }
      else if (markerAt != null) {
        var co = cohortOf(p, markerAt);
        if (co === "excluded") { state = "crosses the marker"; cls = "excluded"; }
        else state = co;
      }
      html += '<tr class="' + cls + '"><td class="left">' + esc(p.sessionID.slice(0, 18)) + '</td>' +
        '<td>' + esc(stamp(p.firstObservedAt)) + '</td>' +
        '<td>' + esc(fmt$(m.totalCost || 0)) + '</td>' +
        '<td>' + esc(tokens) + '</td>' +
        '<td>' + esc(m.cachedInputRatio == null ? "—" : (m.cachedInputRatio * 100).toFixed(1) + "%") + '</td>' +
        '<td>' + esc(m.smells ? m.smells.contextBombs : 0) + '</td>' +
        '<td>' + esc(p.turnCount) + '</td>' +
        '<td>' + esc(state || "—") + '</td></tr>';
    });
    html += "</table></div>";
    return html;
  }

  /**
   * The raw buckets under the charts: what the dots are, in numbers.
   *
   * The bucket's cost is a mean over the sessions whose cost is resolved, so
   * the table says how many sessions it covers and how many were left out
   * because their cost was unresolved. The last column counts the sessions of
   * this bucket that were left out because they are incomplete: that count
   * belongs to the bucket, not to the whole project.
   */
  function renderBucketsTable(buckets) {
    if (!buckets.length) return "";
    var html = '<h2>Buckets</h2><div class="tablewrap"><table class="mpt">' +
      '<tr><th>bucket</th><th>sessions</th><th>mean cost</th><th>turn tokens</th>' +
      '<th>cached</th><th>bombs</th><th>cost excluded</th><th>incomplete</th></tr>';
    buckets.forEach(function (b) {
      var t = b.tokens || {};
      var tokens = t.totalTurnTokens != null
        ? fmt(t.totalTurnTokens)
        : (t.columnBackedTurnTokens != null
          ? fmt(t.columnBackedTurnTokens) + " +" + t.cacheWriteMissingTurns + " missing"
          : "—");
      html += '<tr><td class="left" title="' + esc(b.bucketKey) + '">' + esc(utcDayLabel(b.bucketKey)) + '</td>' +
        '<td>' + esc(b.sessionCount) + '</td>' +
        '<td>' + esc(b.meanTotalCost == null ? "—" : fmt$(b.meanTotalCost)) + '</td>' +
        '<td>' + esc(tokens) + '</td>' +
        '<td>' + esc(b.cachedInputRatio == null ? "—" : (b.cachedInputRatio * 100).toFixed(1) + "%") + '</td>' +
        '<td>' + esc(b.smells ? b.smells.contextBombs : 0) + '</td>' +
        '<td>' + esc(b.excludedCostSessions || 0) + '</td>' +
        '<td>' + esc(b.excludedIncompleteSessions || 0) + '</td></tr>';
    });
    html += "</table></div>";
    return html;
  }

  /**
   * A day or week bucket, shaped like a session point.
   *
   * The server sends the bucket's measures under their own names: a bucket's
   * cost is a mean over the sessions whose cost is resolved, and it has no
   * session id. The page puts them under the same names the charts read, so
   * one chart draws both granularities.
   */
  function bucketPoint(b) {
    return {
      firstObservedAt: b.bucketStart,
      bucketStart: b.bucketStart,
      bucketEnd: b.bucketEnd,
      bucketKey: b.bucketKey,
      sessionID: null,
      lastActivityAt: b.bucketEnd,
      complete: true,
      // A bucket is not an anomalous session: it holds sessions. The
      // anomaly count is reported in the scope line.
      startTimeAnomaly: false,
      turnCount: 0,
      metrics: {
        totalCost: b.meanTotalCost,
        meanTotalCost: b.meanTotalCost,
        zeroCostTokenTurns: 0,
        tokens: b.tokens,
        cachedInputRatio: b.cachedInputRatio,
        smells: b.smells,
        blame: b.blame
          ? {
              topOrigin: b.blame.topOrigin,
              topOriginShare: b.blame.topOriginShare,
              windowSteps: b.blame.windowSteps,
            }
          : null,
        nudges: b.nudges,
        reverts: b.reverts,
        traps: b.traps,
        spendByPair: b.spendByPair,
      },
    };
  }

  /**
   * The plot points of the current series.
   *
   * At session granularity they are the session points; at day or week
   * granularity they are the UTC buckets, reshaped to the same shape. Both
   * carry the same measures, so the charts are drawn the same way at every
   * granularity.
   */
  function plotPoints(d) {
    if (d.granularity === "session") {
      return {
        points: (d.series || []).slice().sort(function (a, b) {
          return a.firstObservedAt - b.firstObservedAt;
        }),
        buckets: [],
      };
    }
    var buckets = (d.buckets || []).slice().sort(function (a, b) {
      return a.bucketStart - b.bucketStart;
    });
    return { points: buckets.map(bucketPoint), buckets: buckets };
  }

  /**
   * The label of one chart's title: the chart says "per session" at session
   * granularity and "per bucket" at day or week granularity, so a reader
   * never has to check the control to know what a dot is.
   */
  function chartTitle(ch, granularity) {
    return granularity === "session" ? ch.title : ch.bucketTitle;
  }

  function renderMetrics() {
    var d = state.metrics;
    if (!d) return;
    var dirs = metricsDirectories();
    var granularity = d.granularity || "session";
    var plotted = plotPoints(d);
    // The raw session points and the raw buckets, for the tables under the
    // charts. The plotted points are what the charts draw.
    var sessionPoints = (d.series || []).slice().sort(function (a, b) {
      return a.firstObservedAt - b.firstObservedAt;
    });
    var bucketList = plotted.buckets;
    var points = plotted.points;
    var markers = d.markers || [];
    var marker = null;
    markers.forEach(function (m) { if (m.markerID === state.metricsMarkerId) marker = m; });
    var markerAt = marker ? marker.markedAt : null;
    // The sessions left out of the buckets' cost means, summed over the
    // buckets. A bucket with an unresolved cost has no usable cost, so
    // averaging its zero would understate the bucket.
    var bucketExcludedCost = bucketList.reduce(function (sum, b) {
      return sum + (b.excludedCostSessions || 0);
    }, 0);

    var html = '<h2 style="margin-top:4px">Metrics over time</h2>';

    // The toolbar: the directory, the granularity, the marker and the control
    // that records one. The record button carries the rule_marker explainer on
    // its own label: the explainer is a <button>, and the browser renders
    // only the inner one of two nested buttons.
    html += '<div class="mtools">' +
      '<label for="mdir">project</label>' +
      '<select id="mdir">' + dirs.map(function (dir) {
        return '<option value="' + esc(dir) + '"' + (dir === state.metricsDirectory ? " selected" : "") +
          '>' + esc(dir) + '</option>';
      }).join("") + '</select>' +
      // The granularity control: what one dot on each chart stands for.
      '<label for="mgran">' + expl("granularity", "granularity", "granularity") + '</label>' +
      '<select id="mgran">' +
      '<option value="session"' + (granularity === "session" ? " selected" : "") + '>session</option>' +
      '<option value="day"' + (granularity === "day" ? " selected" : "") + '>day</option>' +
      '<option value="week"' + (granularity === "week" ? " selected" : "") + '>week</option>' +
      '</select>' +
      '<label for="mmarker">marker</label>' +
      '<select id="mmarker"><option value="">none</option>' + markers.map(function (m) {
        return '<option value="' + esc(m.markerID) + '"' +
          (m.markerID === state.metricsMarkerId ? " selected" : "") + '>' +
          esc(m.ruleLabel) + ' · ' + esc(stamp(m.markedAt)) + '</option>';
      }).join("") + '</select>' +
      '<input type="text" id="mlabel" placeholder="rule label, e.g. smaller file excerpts">' +
      '<button type="button" class="expl ghost" id="madd" data-issue="rule_marker" ' +
      'data-label="record marker" aria-haspopup="dialog" aria-describedby="issue-desc-rule_marker">' +
      'record marker</button>' +
      '</div>';

    // What a marker is, in plain words: the user's declaration, not a proof.
    html += '<p class="mnote">A ' + expl("rule_marker", "rule marker") + ' records the time you say ' +
      'project guidance took effect. It is your declaration: it does not check the file and it does ' +
      'not prove any session loaded the rule.</p>';

    // The scope line: how much history there is and what was left out. A
    // short series announces its own length.
    var pointWord = granularity === "session"
      ? "session point"
      : (granularity === "day" ? "day bucket" : "week bucket");
    html += '<div class="mscope">' +
      '<span><b>' + d.pointCount + '</b> ' + pointWord + (d.pointCount === 1 ? "" : "s") + '</span>' +
      '<span><b>' + d.sessionCount + '</b> complete</span>' +
      '<span>history from <b>' + esc(stamp(d.historyStart)) + '</b></span>' +
      '<span>through <b>' + esc(stamp(d.through)) + '</b></span>' +
      (d.excludedIncompleteSessions
        ? '<span><b>' + d.excludedIncompleteSessions + '</b> incomplete, left out of the cohorts</span>' : "") +
      // The series-level anomaly count covers every anomalous complete
      // session in the directory, not just the selected marker's windows.
      (d.excludedStartTimeAnomalies
        ? '<span><b>' + d.excludedStartTimeAnomalies + '</b> start-time anomal' +
          (d.excludedStartTimeAnomalies === 1 ? "y" : "ies") +
          ' in this project, left out of every cohort</span>' : "") +
      '<span>granularity <b>' + esc(granularity) + '</b></span>' +
      (granularity === "session"
        ? '<span>dots are ordered by first observed activity, one per session</span>'
        : '<span>one dot per UTC ' + esc(granularity) + ', on a date axis</span>') +
      // The bucket's cost is a mean over the sessions whose cost is
      // resolved. The excluded count says how many were left out, so a
      // smaller mean count than the bucket holds is explained.
      (granularity !== "session" && bucketExcludedCost
        ? '<span><b>' + bucketExcludedCost + '</b> session' +
          (bucketExcludedCost === 1 ? "" : "s") +
          ' with an unresolved cost, left out of the cost mean</span>' : "") +
      '</div>';

    if (!points.length) {
      html += '<div class="empty">no sessions recorded for this project yet</div>';
      $("main").innerHTML = html;
      wireMetrics();
      return;
    }

    // The charts.
    //
    // The plotted points are what the charts draw: the session points at
    // session granularity, the buckets at day or week granularity. The
    // availability notes are computed from the same rows, so the note and
    // the chart always agree.
    html += '<div class="mcharts">';
    METRIC_CHARTS.forEach(function (ch) {
      var fmtValue = chartFormat(ch.kind);
      // The cohort muting is a session-level rule: a bucket holds sessions,
      // and the marker cohorts are drawn from the session points. The marker
      // line itself still appears on the date axis: a marker is a time.
      var muted = (markerAt != null && granularity === "session") ? function (p) {
        var co = cohortOf(p, markerAt);
        return co === "excluded";
      } : null;
      var note = "";
      if (ch.kind === "tokens") {
        var missing = points.filter(function (p) {
          var t = p.metrics && p.metrics.tokens;
          return t && t.totalTurnTokens == null && t.columnBackedTurnTokens != null;
        }).length;
        if (missing) {
          note = missing + " " + (granularity === "session" ? "session" : "bucket") +
            (missing === 1 ? " shows" : "s show") +
            " the column-backed subtotal: a turn's cache-write value is missing.";
        }
      }
      var title = chartTitle(ch, granularity);
      var subtitle = esc(ch.sub);
      // The revert chart's empty state is the honest one: no revert row in
      // scope means "no revert history", not "nothing was ever wasted".
      var reverts = points.filter(function (p) {
        var r = p.metrics && p.metrics.reverts;
        return r && r.count > 0;
      }).length;
      if (ch.kind === "reverts" && !reverts) subtitle += " — no revert history";
      if (ch.kind === "nudges") {
        var off = points.filter(function (p) {
          var n = p.metrics && p.metrics.nudges;
          return n && n.enabled === false;
        }).length;
        var unknown = points.filter(function (p) {
          var n = p.metrics && p.metrics.nudges;
          return !n || n.enabled === null;
        }).length;
        var parts = [];
        if (off) parts.push(off + " with nudges disabled");
        if (unknown) parts.push(unknown + " with an unknown setting");
        if (parts.length) subtitle += " — unavailable for " + parts.join(", ");
      }
      var body = (ch.kind === "reverts" && !reverts)
        ? '<div class="mempty">' + expl("empty_state", "no revert history") + '</div>'
        : chartSvg(points, ch.kind, {
            markerAt: markerAt,
            muted: muted,
            title: title,
            ariaLabel: title,
            timeAxis: granularity !== "session",
            formatValue: fmtValue,
            formatMax: fmtValue
          });
      html += '<div class="mchart"><div class="ct">' +
        (ch.issue ? expl(ch.issue, esc(title), title) : esc(title)) + '</div>' +
        '<div class="cs">' + subtitle + (note ? " — " + esc(note) : "") + '</div>' +
        body +
        // The axis caption, in HTML: the explainer is a <button>, and a
        // button cannot live inside an SVG <text>.
        '<div class="maxis">' + expl("first_observed", "first observed activity", "first observed activity") +
        '</div></div>';
    });
    html += '</div>';

    // The legend: which dot is which.
    html += '<div class="mlegend">' +
      '<span class="k"><span class="sw session"></span>' +
      (granularity === "session" ? "complete session" : "bucket") + '</span>' +
      (markerAt != null ? '<span class="k"><span class="sw muted"></span>excluded from both cohorts</span>' : "") +
      '<span class="k"><span class="sw warn"></span>start-time anomaly</span>' +
      '<span class="k">an open ring means the measure is unavailable, not zero</span>' +
      '</div>';

    // The trap signatures of the scope: findings and distinct sessions
    // separately. They are the same grouping the across-sessions page
    // draws, so a reader can move between the two views.
    html += renderTrapFrequency(points);

    // The spend share of the scope, per agent/model pair. This is the
    // per-turn attribution, and it stays separate from the whole-session
    // routing table on the across-sessions page.
    html += renderSpendShare(points);

    // The per-turn spend series: every turn's own cost, billed to the pair
    // it ran on. The across-sessions page shows the same series next to its
    // routing table, where the whole-session attribution is the other half
    // of the comparison.
    html += renderPerTurnSpend(points);
    // The before/after card.
    html += renderComparison(d.comparison, marker);

    // The markers of this directory.
    html += '<div class="mmarkers"><h2>Rule markers</h2>';
    if (!markers.length) {
      html += '<div class="sub">none recorded for this project yet</div>';
    } else {
      html += '<div class="tablewrap"><table class="gridt"><tr><th>label</th><th>recorded at</th><th>select</th></tr>' +
        markers.map(function (m) {
          return '<tr><td class="wrap">' + esc(m.ruleLabel) + '</td>' +
            '<td class="soft">' + esc(stamp(m.markedAt)) + '</td>' +
            '<td><button class="ghost" data-marker="' + esc(m.markerID) + '">' +
            (m.markerID === state.metricsMarkerId ? "selected" : "compare") + '</button></td></tr>';
        }).join("") + "</table></div>";
    }
    html += '</div>';

    // The raw points: the session table at session granularity, the bucket
    // table at day and week granularity. Only the rows the charts drew are
    // listed, so a reader can check the numbers behind the dots.
    html += '<div class="mpoints">' +
      (granularity === "session"
        ? renderPointsTable(sessionPoints, markerAt)
        : renderBucketsTable(bucketList)) +
      '</div>';

    $("main").innerHTML = html;
    wireMetrics();
  }

  /** The metrics view's own controls: the directory, the granularity, the marker, the marker form. */
  function wireMetrics() {
    var dir = $("mdir");
    if (dir) {
      dir.onchange = function () {
        state.metricsDirectory = dir.value;
        // The markers belong to the directory: the selected one does not
        // carry over.
        state.metricsMarkerId = null;
        loadMetrics();
      };
    }
    // The granularity control: one dot per session, per UTC day or per UTC
    // week. The marker stays: a marker is a time, and it falls on the same
    // axis whatever the granularity is.
    var gran = $("mgran");
    if (gran) {
      gran.onchange = function () {
        state.metricsGranularity = gran.value || "session";
        loadMetrics();
      };
    }
    var markerSel = $("mmarker");
    if (markerSel) {
      markerSel.onchange = function () {
        state.metricsMarkerId = markerSel.value || null;
        loadMetrics();
      };
    }
    Array.prototype.forEach.call($("main").querySelectorAll("[data-marker]"), function (btn) {
      btn.onclick = function () {
        var id = btn.getAttribute("data-marker");
        state.metricsMarkerId = state.metricsMarkerId === id ? null : id;
        loadMetrics();
      };
    });
    var add = $("madd");
    if (add) {
      // The capture phase: the explainer's document-level click handler
      // stops the propagation, so a bubble-phase handler on this button
      // would never run. The button is both the control and the explainer,
      // so it has to record the marker and open the explanation.
      add.addEventListener("click", function () {
        var input = $("mlabel");
        var label = input && input.value ? input.value.trim() : "";
        if (!label) {
          toast("type what changed in the project guidance first");
          if (input) input.focus();
          return;
        }
        if (!state.metricsDirectory) { toast("no project directory selected"); return; }
        toast("recording the marker…");
        fetch("/api/metrics/markers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ directory: state.metricsDirectory, ruleLabel: label })
        }).then(function (r) { return r.json(); }).then(function (d) {
          if (d && d.markerID) {
            state.metricsMarkerId = d.markerID;
            toast("marker recorded — it is your declaration, not a verified change");
            loadMetrics();
          } else {
            toast("failed: " + ((d && d.error) || "unknown"));
          }
        }).catch(function (err) {
          toast("failed: " + (err && err.message ? err.message : String(err)));
        });
      }, true);
    }
  }

  /** Re-render whatever the path points at, without touching the history. */
  function refreshCurrent() {
    if (state.view === "overview") { loadOverview(); return; }
    if (state.view === "metrics") { loadMetrics(); return; }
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
    if (state.view === "overview" || state.view === "metrics") {
      var id = state.lastSession || (state.sessions[0] && state.sessions[0].sessionID);
      if (id) { select(id); return; }
      state.view = "session";
      $("viewbtn").textContent = "across sessions";
      markTab("session");
      renderSidebar();
      $("main").innerHTML = '<div class="empty">select a session</div>';
      navigate("/");
      return;
    }
    state.lastSession = state.selected || state.lastSession;
    showOverview({});
  };
  // The tab strip: the three views, each reachable by clicking as well as
  // by URL. The metrics tab is the one the metrics view lives behind.
  Array.prototype.forEach.call($("tabs").querySelectorAll(".tab"), function (el) {
    el.onclick = function (event) {
      event.preventDefault();
      var tab = el.getAttribute("data-tab");
      if (tab === "metrics") { showMetrics({}); return; }
      if (tab === "overview") { showOverview({}); return; }
      var id = state.lastSession || (state.sessions[0] && state.sessions[0].sessionID);
      if (id) select(id);
      else {
        state.view = "session";
        markTab("session");
        renderSidebar();
        $("main").innerHTML = '<div class="empty">select a session</div>';
      }
    };
  });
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
    // The link to the metrics view. The across-sessions page is the live
    // snapshot of the recent sessions; the metrics view is the same project's
    // history over time. A reader who wants the history should not have to
    // guess which tab holds it.
    html += '<div class="sub" style="margin-bottom:12px">Looking for the history of a project? ' +
      'Open the <a href="' + esc(TT.metrics) + '" data-tab="metrics">Metrics</a> view: it plots the ' +
      'same measures per session, per day or per week.</div>';
    html += '<div class="stats">' +
      stat("sessions analyzed", o.analyzedSessions, "") +
      stat("trap clusters", o.traps.length, "", "trap_cluster") +
      stat("routing rows with a note", o.routing.filter(function (r) { return r.priceNote || r.contextNote; }).length,
        o.routing.some(function (r) { return r.priceNote || r.contextNote; }) ? "warn" : "") +
      '</div>';

    html += "<h2>" + expl("trap_cluster", "Recurring Token Traps — same expensive habit, many sessions") + "</h2>";
    if (!o.traps.length) html += '<div class="sub">' + expl("empty_state", "no repeated habits yet") + '</div>';
    else {
      html += '<div class="tablewrap"><table class="gridt"><tr><th>kind</th><th>signature</th><th>sessions</th><th>times</th><th>worst example</th></tr>' +
        o.traps.map(function (t) {
          var worst = t.worstExample || "";
          // Truncated by the CSS, with the full text in the title attribute:
          // slicing the string here cut words in half.
          return '<tr><td class="soft">' + expl("trap_cluster", esc(t.kind)) + '</td><td class="wrap">' + esc(t.signature) + '</td>' +
            '<td>' + t.sessions.length + '</td><td>' + t.occurrences + '</td>' +
            '<td class="soft wrap" title="' + esc(worst) + '">' + esc(worst) + '</td></tr>';
        }).join("") + "</table></div>";
    }

    // The two attributions, side by side.
    //
    // The routing table bills a whole session to the pair of its latest
    // turn. The per-turn series bills every turn to the pair it ran on, so
    // a session that switched models lands on two rows. They are different
    // measurements of the same spend, and the labels say which is which:
    // "whole-session attribution" and "per-turn attribution".
    html += "<h2>Model Routing — observed spend per agent + model</h2>";
    html += '<div class="routing">';
    html += '<div class="rcol">';
    html += '<div class="rhead">' + expl("routing_attribution", "whole-session attribution") + '</div>';
    if (!o.routing.length) html += '<div class="sub">' + expl("empty_state", "no data") + '</div>';
    else {
      html += '<div class="sub">Cost per step is context size × price per token. A note names which of the two is driving the spend. Rows are grouped by the session’s latest turn’s agent and model.</div>';
      html += '<div class="tablewrap"><table class="gridt"><tr><th>agent</th><th>model</th><th>sessions</th><th>steps</th><th>cost</th><th>$/step</th><th>ctx/step</th><th>$/M tok</th><th>ttft</th><th>' + expl("session_state", "success") + '</th></tr>' +
        o.routing.map(function (r) {
          var notes = "";
          // The ▲ belongs to the note, so it goes inside the explainer: the
          // panel then heads itself with the whole note, as the page shows it.
          if (r.priceNote) notes += '<span class="note">' + expl("routing_price_note", "▲ " + esc(r.priceNote), "▲ " + r.priceNote) + '</span>';
          if (r.contextNote) notes += '<span class="note">' + expl("routing_context_note", "▲ " + esc(r.contextNote), "▲ " + r.contextNote) + '</span>';
          var cls = r.priceNote ? "note-price" : (r.contextNote ? "note-context" : "");
          return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td class="soft">' + esc(r.agent) + '</td><td>' + esc(r.model) + '</td>' +
            '<td>' + r.sessions + '</td><td>' + r.steps + '</td><td>' + fmt$(r.cost) + '</td><td>' + fmt$(r.costPerStep) + '</td>' +
            '<td>' + fmt(Math.round(r.avgContextPerStep || 0)) + '</td>' +
            '<td>' + (r.costPerMillionTokens != null ? "$" + r.costPerMillionTokens.toFixed(4) : "—") + '</td>' +
            '<td>' + (r.avgFirstTokenMs != null ? (r.avgFirstTokenMs / 1000).toFixed(1) + "s" : "—") + '</td>' +
            // No settled outcome anywhere in the group means "not finished
            // yet", not "always failed".
            '<td>' + expl("session_state", r.successRate != null ? Math.round(100 * r.successRate) + '%' : "—") + '</td></tr>' +
            (notes ? '<tr class="' + cls + '"><td colspan="10" style="font-family:inherit">' + notes + '</td></tr>' : '');
        }).join("") + "</table></div>";
    }
    html += '</div>';

    // The per-turn series: the same spend, attributed per turn.
    html += '<div class="rcol">';
    html += '<div class="rhead">' + expl("per_turn_attribution", "per-turn attribution") + '</div>';
    var perTurn = o.perTurnSpend || [];
    if (!perTurn.length) {
      html += '<div class="sub">' + expl("empty_state", "no per-turn spend recorded yet") + '</div>';
    } else {
      html += '<div class="sub">Each turn’s own cost is billed to the pair it ran on, so a session that switched models appears on more than one row. The routing table bills the whole session to its latest turn’s pair instead.</div>';
      html += '<div class="tablewrap"><table class="gridt"><tr><th>agent</th><th>model</th><th>sessions</th><th>turns</th><th>turn cost</th><th>share</th></tr>' +
        perTurn.map(function (p) {
          return '<tr><td class="soft">' + esc(p.agent) + '</td><td>' + esc(p.modelID) + '</td>' +
            '<td>' + p.sessions + '</td><td>' + p.turnCount + '</td><td>' + fmt$(p.turnCost) + '</td>' +
            '<td>' + (p.share == null ? "—" : (p.share * 100).toFixed(1) + "%") + '</td></tr>';
        }).join("") + "</table></div>";
    }
    html += '</div>';
    html += '</div>';

    html += "<h2>" + expl("smell_heatmap", "Smell Heatmap — recent sessions") + "</h2>";
    html += '<div class="heat">' + o.sessions.slice(0, 24).map(function (s) {
      var dots = (s.smellKinds || []).map(function (k) {
        var cls = k === "context_bomb" ? "bomb" : k === "thrash_loop" ? "thrash" : "cliff";
        // Each dot is one smell kind: hovering it explains that kind, and
        // clicking it opens the same explanation. The dot is a button, so it
        // sits beside the link instead of inside it.
        return '<button type="button" class="expl expl-dot" data-issue="' + k + '" data-label="' + esc(k) + '" ' +
          'aria-haspopup="dialog" aria-describedby="issue-desc-' + k + '" aria-label="' + esc(k) + '">' +
          '<span class="d ' + cls + '"></span></button>';
      }).join("");
      var label = s.title || s.sessionID.slice(0, 10);
      // Truncated by the CSS, with the full text in the title attribute.
      return '<span class="hcell"><a class="hcell-link" href="' + esc(s.path) + '" data-sid="' + esc(s.sessionID) + '" title="' + esc(label) + '">' +
        '<span class="label">' + esc(label) + '</span></a>' + dots + '</span>';
    }).join("") + '</div>';
    $("main").innerHTML = html;
    wireLinks();
  }

  // The explainer needs its tip, panel and description elements before the
  // first render, because the rendered labels are the ones it listens to.
  initExplainer();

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
