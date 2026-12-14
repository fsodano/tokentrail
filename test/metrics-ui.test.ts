// The metrics view's own page behaviour.
//
// The dashboard is one template string with an inline script, so the router
// cannot be imported. These tests execute the shipped script's router in a
// small harness: the functions are cut out of the page by name and run
// against a fake DOM, so a change that breaks the router breaks a test.
//
// What a string assertion cannot do is prove the browser draws the charts
// legibly. That was checked in a browser, not here.

import { describe, expect, test } from "bun:test"
import { UI_HTML } from "../src/presentation/pages/ui.ts"

/** The page's inline script: the second <script> block, the one with the app. */
function inlineScript(): string {
  const scripts = [...UI_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "")
  // The first script only assigns window.TT; the second is the app.
  const app = scripts.find((s) => s.includes("routeFromLocation"))
  expect(app).toBeDefined()
  return app!
}

/** The copy the page embeds in its inline script. */
function embeddedCopyMap(): Record<string, { label: string; tooltip: string; explain: string }> {
  const m = UI_HTML.match(/var ISSUES = (\{.*\});/)
  expect(m).not.toBeNull()
  expect(m?.[1]).toBeDefined()
  return JSON.parse(m![1]!)
}

/**
 * Cut one top-level function out of the script, braces balanced.
 *
 * The page's script is one big IIFE, so the function bodies are indented and
 * the closing brace sits at a known indent. Brace counting is safer than a
 * regex because the bodies contain braces of their own.
 */function extractFunction(name: string): string {
  const src = inlineScript()
  const start = src.indexOf(`function ${name}(`)
  expect(start).toBeGreaterThan(-1)
  const open = src.indexOf("{", start)
  let depth = 0
  for (let i = open; i < src.length; i++) {
    const ch = src[i]
    if (ch === "{") depth++
    else if (ch === "}") {
      depth--
      if (depth === 0) return src.slice(start, i + 1)
    }
  }
  throw new Error(`unbalanced braces in ${name}`)
}

/**
 * The date an axis label names.
 *
 * A bucket prints its own UTC date. A session prints the local date of the
 * moment it was first observed, which is a real instant and not a bucket
 * edge.
 */
function axisDateIn(tz: string, point: unknown): string {
  const src = [
    extractFunction("utcDayLabel"),
    extractFunction("axisDate"),
    `function dayStamp(ts) { return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" }); }`,
  ].join("\n")
  const fn = new Function("point", `process.env.TZ = ${JSON.stringify(tz)};\n${src}\nreturn axisDate(point);`)
  return fn(point) as string
}

/** What the inline router returns: a view kind and, for some views, its id. */
type Route = { kind: string; id?: string; key?: string }

/**
 * Run the page's per-step composition chart against a synthetic session.
 *
 * The chart is one function inside the inline script, so it is cut out by
 * name and run with the few helpers it needs. The step count is the argument:
 * the cap has to hold for the longest session in the database, not only for
 * a short one.
 */
function flameFor(steps: number): string {
  const src = [
    extractFunction("flameSvg"),
    `function esc(s) { return s == null ? "" : String(s); }`,
    `function fmt(n) { return Math.round(n).toLocaleString("en-US"); }`,
    `function expl(key, html) { return html; }`,
  ].join("\n")
  const fn = new Function("a", `${src}\nreturn flameSvg(a);`)
  const turns = Array.from({ length: steps }, () => ({
    tokens: { input: 100, cacheRead: 1000, output: 10, reasoning: 5 },
  }))
  const a = { session: { parentID: undefined }, delta: { segments: [{ turns }] } }
  return fn(a) as string
}

type Harness = {
  calls: string[]
  route: (path: string) => Route
  apply: (route: Route, opts?: unknown) => void
}

/**
 * Run the page's router with a fake DOM.
 *
 * The harness records which view function was called, so a test can assert
 * that `/metrics` dispatches the metrics view and nothing else.
 */
function harness(): Harness {
  const calls: string[] = []

  // The DOM the router touches: an element per id, a fake tab strip and a
  // fake history.
  const elements: Record<string, unknown> = {}
  const makeEl = (id: string) => ({
    id,
    innerHTML: "",
    textContent: "",
    style: {},
    classList: { toggle: () => {}, add: () => {}, remove: () => {} },
    querySelectorAll: () => [],
    querySelector: () => null,
    appendChild: () => {},
    setAttribute: () => {},
    getAttribute: () => null,
    focus: () => {},
    contains: () => false,
    onclick: null,
    onchange: null,
  })

  const src = [
    extractFunction("decode"),
    extractFunction("routeFromLocation"),
    extractFunction("applyRoute"),
    // The router's collaborators, stubbed so the test sees which one ran.
    `var TT = ${JSON.stringify({ session: "/session/", project: "/project/", overview: "/overview", metrics: "/metrics" })};`,
    `var location = { pathname: "" };`,
    `var history = { pushState: function () {}, replaceState: function () {} };`,
    `var state = { sessions: [], projects: [] };`,
    `function $(id) { return elements[id] || (elements[id] = makeEl(id)); }`,
    `function renderSidebar() {}`,
    `function esc(s) { return s == null ? "" : String(s); }`,
    `function expl(key, html) { return html; }`,
    // The view dispatchers the router can call.
    `function showOverview(opts) { calls.push("overview"); }`,
    `function showProject(key, opts) { calls.push("project"); }`,
    `function select(id, opts) { calls.push("session"); }`,
    `function showMetrics(opts) { calls.push("metrics"); }`,
  ].join("\n")

  const fn = new Function(
    "elements",
    "makeEl",
    "calls",
    `${src}\nreturn { route: routeFromLocation, apply: applyRoute };`,
  )
  const api = fn(elements, makeEl, calls) as {
    route: () => Route
    apply: (route: Route, opts?: unknown) => void
  }

  return {
    calls,
    // The router reads `location.pathname`, so the fake location has to
    // follow the path the test asks about.
    route: (path: string) => {
      const loc = { pathname: path }
      const src2 =
        extractFunction("decode") + "\n" + extractFunction("routeFromLocation") +
        `\nvar TT = ${JSON.stringify({ session: "/session/", project: "/project/", overview: "/overview", metrics: "/metrics" })};` +
        `\nvar location = loc;\nreturn routeFromLocation();`
      return new Function("loc", src2)(loc) as Route
    },
    apply: (route, opts) => api.apply(route, opts),
  }
}

describe("the inline router", () => {
  test("/metrics dispatches the metrics view", () => {
    const h = harness()
    const route = h.route("/metrics")
    expect(route).toEqual({ kind: "metrics" })
    h.apply(route)
    expect(h.calls).toEqual(["metrics"])
  })

  test("the other views still dispatch their own views", () => {
    const overview = harness()
    overview.apply(overview.route("/overview"))
    expect(overview.calls).toEqual(["overview"])

    const session = harness()
    session.apply(session.route("/session/ses_1"))
    expect(session.calls).toEqual(["session"])

    const project = harness()
    project.apply(project.route("/project/demo-1a2b3c4d"))
    expect(project.calls).toEqual(["project"])
  })

  test("the metrics route does not shadow the session or project routes", () => {
    // "/metrics" is an exact path: a session id that starts with "metrics"
    // is still a session.
    const h = harness()
    expect(h.route("/session/metrics")).toEqual({ kind: "session", id: "metrics" })
    expect(h.route("/project/metrics")).toEqual({ kind: "project", key: "metrics" })
  })
})

describe("the metrics view is reachable", () => {
  test("the page ships a metrics tab that points at the metrics route", () => {
    expect(UI_HTML).toContain('data-tab="metrics"')
    // The label is capitalised: the other two tabs are lowercase because
    // they read as places, and this one is the tab a reader looks for.
    expect(UI_HTML).toContain(">Metrics</a>")
  })

  test("the tab strip sits outside the header's button container", () => {
    // The header keeps its three buttons in one unwrappable container
    // (PR #28). The metrics tab is a separate row, so the header layout is
    // untouched.
    const header = UI_HTML.match(/<header>[\s\S]*?<\/header>/)?.[0]
    expect(header).toBeDefined()
    expect(header!).not.toContain('data-tab="metrics"')
    expect(UI_HTML.indexOf('id="tabs"')).toBeGreaterThan(UI_HTML.indexOf("</header>"))
  })

  test("the router reads the metrics route from the injected table", () => {
    expect(UI_HTML).toContain("if (p === TT.metrics) return { kind: \"metrics\" };")
    expect(UI_HTML).toContain('if (route.kind === "metrics") { showMetrics(opts); return; }')
  })
})

describe("the metrics view keeps the promises the proposal makes", () => {
  /** The metrics view's own source, from its banner comment to the tab wiring. */
  function metricsViewSource(): string {
    const start = UI_HTML.indexOf("// -- the metrics view")
    const end = UI_HTML.indexOf('function renderOverview()')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    return UI_HTML.slice(start, end)
  }

  test("no trend arrow and no percentage-change badge", () => {
    // A short series of dots must not be dressed up as a trend. The check
    // is on the code, not the comments: the comments are allowed to name
    // the rule they implement.
    const view = metricsViewSource()
    // strip the comments so a comment about trends does not fail here
    const code = view
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n")
    expect(code).not.toContain("▲")
    expect(code).not.toContain("▼")
    expect(code).not.toContain("trend")
    expect(code).not.toContain("% change")
    expect(code).not.toContain("%-")
    // and no line connects the dots
    expect(code).not.toContain("<polyline")
    expect(code).not.toContain("<path")
  })

  test("the before/after result is labelled descriptive only", () => {
    expect(UI_HTML).toContain('class="mstamp">descriptive only<')
  })

  test("the delta is a plain number, never coloured as an improvement", () => {
    // The delta is printed with the same formatter as the means; no class
    // decides that a negative number is good.
    const view = UI_HTML.slice(UI_HTML.indexOf("function renderComparison"))
    expect(view).toContain("after minus before")
    expect(view).not.toContain("improvement")
    expect(view).not.toContain("better")
    expect(view).not.toContain("worse")
  })

  test("the x-axis is labelled first observed activity", () => {
    expect(UI_HTML).toContain('expl("first_observed", "first observed activity", "first observed activity")')
    // the caption itself never says "session start"; the explainer's copy
    // mentions the phrase only to deny it.
    const caption = UI_HTML.match(/expl\("first_observed", "([^"]*)"/)?.[1]
    expect(caption).toBe("first observed activity")
  })

  test("the two anomaly counts say which scope each one covers", () => {
    // The scope line shows the series-level count: every anomalous complete
    // session in the project directory, not just the selected marker's.
    expect(UI_HTML).toContain("in this project, left out of every cohort")
    // The comparison card shows the marker-window count: the same sessions
    // its cohorts were drawn from.
    const card = UI_HTML.slice(
      UI_HTML.indexOf("function renderComparison"),
      UI_HTML.indexOf("function renderPerTurnSpend"),
    )
    expect(card).toContain("excluded: the first turn predates the first observation.")
    expect(card).not.toContain("in this project")
  })

  test("the two attributions are labelled apart on the overview page", () => {
    // The routing table is whole-session attribution; the series beside it
    // is per-turn attribution. They must not look like the same thing.
    expect(UI_HTML).toContain('expl("routing_attribution", "whole-session attribution")')
    expect(UI_HTML).toContain('expl("per_turn_attribution", "per-turn attribution")')
  })

  test("the metrics tab shows the per-turn spend share per pair", () => {
    expect(UI_HTML).toContain("function renderPerTurnSpend(points)")
    expect(UI_HTML).toContain("Per-turn spend by pair")
  })

  test("the per-turn table's empty state is one of the sheet's listed states", () => {
    // The sheet lists the strings the page renders when a panel is empty.
    expect(UI_HTML).toContain('expl("empty_state", "no per-turn spend recorded yet")')
  })

  test("the per-turn copy names both reasons the two totals can differ", () => {
    // Attribution is the point of the two views; coverage is the second
    // reason a reader will see: a session whose snapshot is not current yet
    // contributes nothing to the per-turn series.
    const copy = embeddedCopyMap()
    expect(copy["per_turn_attribution"]?.explain).toContain("attribution")
    expect(copy["per_turn_attribution"]?.explain).toContain("metric snapshot has been computed")
    expect(copy["per_turn_attribution"]?.explain).toContain("lower than the routing table's live total")
    // and the whole-session entry says its own total is the live figure
    expect(copy["routing_attribution"]?.explain).toContain("total is the live figure")
  })

  test("the page says plainly that a marker is a declaration, not a proof", () => {
    expect(UI_HTML).toContain("It is your declaration")
    expect(UI_HTML).toContain("not prove any session loaded the rule")
  })

  test("the history start and the point count are shown", () => {
    // A handful of dots must announce its own length.
    expect(UI_HTML).toContain("history from <b>")
    expect(UI_HTML).toContain("session point")
  })

  test("a session with no turns stays visible and its token measure is unavailable", () => {
    // An open ring means "not measured"; a filled dot at zero would claim
    // the session used no tokens.
    expect(UI_HTML).toContain("an open ring means the measure is unavailable, not zero")
    expect(UI_HTML).toContain('fill="none"')
  })

  test("the turn-token chart falls back to the column-backed subtotal", () => {
    expect(UI_HTML).toContain("the column-backed subtotal")
    expect(UI_HTML).toContain("t.totalTurnTokens != null ? t.totalTurnTokens : t.columnBackedTurnTokens")
  })

  test("the granularity control offers session, day and week", () => {
    // Slice 4 ships the day and weekly rollups, so the control offers all
    // three and the scope line says which one is active.
    expect(UI_HTML).toContain('id="mgran"')
    expect(UI_HTML).toContain('<option value="session"')
    expect(UI_HTML).toContain('<option value="day"')
    expect(UI_HTML).toContain('<option value="week"')
    expect(UI_HTML).toContain("granularity <b>' + esc(granularity) + '</b></span>")
    // The label is an explainer, so the sheet's copy is reachable.
    expect(UI_HTML).toContain('expl("granularity", "granularity", "granularity")')
  })

  test("the granularity control asks the API for the granularity it shows", () => {
    // The page must not ask for the session series and then draw buckets of
    // its own: the buckets come from the server, computed in UTC.
    expect(UI_HTML).toContain('"&granularity=" + encodeURIComponent(state.metricsGranularity)')
  })

  test("the day and week charts use a date axis, the session chart does not", () => {
    // The session axis is an ordered list of sessions, one slot each: the
    // stored history spans a day or two, so a time-proportional axis would
    // stack every dot on the same pixel. The buckets are real intervals, so
    // they get a real axis.
    expect(UI_HTML).toContain("timeAxis: granularity !== \"session\"")
    expect(UI_HTML).toContain("var timeAxis = opts.timeAxis === true;")
  })

  test("the bucket axis label is the bucket's UTC date, not the reader's local date", () => {
    // The defect: the axis label rendered the bucket's start (midnight UTC)
    // in the reader's own timezone, so it printed the day before the bucket
    // the table right below it lists.
    const bucket = { bucketKey: "2026-12-06", firstObservedAt: Date.UTC(2026, 11, 6) }
    // Buenos Aires is UTC-3: midnight UTC is the previous day there.
    expect(axisDateIn("America/Buenos_Aires", bucket)).toBe("Dec 6")
    expect(axisDateIn("Asia/Tokyo", bucket)).toBe("Dec 6")
    expect(axisDateIn("UTC", bucket)).toBe("Dec 6")
  })

  test("a session's axis label is still the local date of its first observation", () => {
    // A session's first-observed moment is a real instant, not a bucket
    // edge, so it keeps the local rendering.
    const session = { firstObservedAt: Date.UTC(2026, 11, 6, 15, 0, 0) }
    expect(axisDateIn("America/Buenos_Aires", session)).toBe("Dec 6")
    expect(axisDateIn("UTC", session)).toBe("Dec 6")
  })

  test("a bucket is drawn with the session charts, under the same measure names", () => {
    // The server sends the bucket's measures under their own names. The page
    // reshapes them, so one chart draws both granularities.
    expect(UI_HTML).toContain("function bucketPoint(b)")
    expect(UI_HTML).toContain("meanTotalCost: b.meanTotalCost")
    expect(UI_HTML).toContain("totalCost: b.meanTotalCost")
  })

  test("the charts cover the rest of the catalogue", () => {
    for (const title of [
      "Total cost per session",
      "Turn tokens per session",
      "Cached-input ratio",
      "Context bombs per session",
      "Thrash loops per session",
      "Cache cliffs per session",
      "Top-origin share of billed input",
      "Nudge count",
      "Reverted / wasted burn",
    ]) {
      expect(UI_HTML).toContain(title)
    }
    // The bucket titles say what one dot is, so a reader never has to check
    // the control to know.
    expect(UI_HTML).toContain("Mean cost per bucket")
    expect(UI_HTML).toContain("Recurring-trap frequency")
    expect(UI_HTML).toContain("Spend share by agent/model pair")
  })

  test("the nudge count is unavailable, not zero, when the setting is unknown", () => {
    // A count of zero would read as "the agent never needed a nudge".
    expect(UI_HTML).toContain("n.enabled === true && n.count != null ? n.count : null")
    expect(UI_HTML).toContain("unavailable when nudges were off or unknown")
  })

  test("the reverted burn shows no revert history until a revert exists", () => {
    // The database holds no revert rows at all until OpenCode reports one.
    // A flat zero line would read as "nothing was ever wasted".
    expect(UI_HTML).toContain('expl("empty_state", "no revert history")')
    expect(UI_HTML).toContain("r.count > 0 && r.wastedCost != null ? r.wastedCost : null")
  })

  test("the trap frequency counts the findings and the distinct sessions apart", () => {
    expect(UI_HTML).toContain("function renderTrapFrequency(points)")
    expect(UI_HTML).toContain("<th>sessions</th><th>findings</th>")
  })

  test("the spend share is labelled as the per-turn attribution", () => {
    expect(UI_HTML).toContain("function renderSpendShare(points)")
    expect(UI_HTML).toContain('expl("spend_share", "Spend share by agent/model pair")')
  })

  test("the session page draws a per-step token composition", () => {
    expect(UI_HTML).toContain("function flameSvg(a)")
    expect(UI_HTML).toContain('expl("flame_composition", "Per-step token composition")')
    // The three parts of the band.
    expect(UI_HTML).toContain("band-cached")
    expect(UI_HTML).toContain("band-input")
    expect(UI_HTML).toContain("band-output")
    // And the copy says what it is not.
    expect(UI_HTML).toContain("not a call stack")
  })

  test("the flame chart's height is capped, so a long session stays readable", () => {
    // The cap has to hold for the longest session in the database, not just
    // for a short one. The chart is run here against a synthetic session
    // with 4,591 steps: the one the review measured.
    const svg = flameFor(4591)
    const viewBox = svg.match(/viewBox="0 0 (\d+) (\d+)"/)
    expect(viewBox).not.toBeNull()
    const height = Number(viewBox![2])
    // The drawing area is 520 units and the padding is 30: the height cannot
    // grow with the step count.
    expect(height).toBeLessThanOrEqual(550)
    // And the bands it draws stay countable: at most three parts per step.
    const rects = svg.match(/<rect /g) ?? []
    expect(rects.length).toBeLessThanOrEqual(3 * 200)
    // The steps the chart leaves out are counted, never dropped silently.
    expect(svg).toContain("4,391 earlier steps not drawn")
  })

  test("a short session draws every step", () => {
    const svg = flameFor(12)
    expect(svg).toContain("viewBox=\"0 0 520 ")
    // No step is left out, so no note.
    expect(svg).not.toContain("not drawn")
    // One band per step, split into the three parts.
    expect((svg.match(/<rect /g) ?? []).length).toBe(36)
  })

  test("the metrics view is reachable from the across-sessions page", () => {
    // A reader who cannot find the charts will say they are missing.
    expect(UI_HTML).toContain('data-tab="metrics">Metrics</a>')
    expect(UI_HTML).toContain('a[data-tab]')
  })

  test("the metrics tab is capitalised", () => {
    expect(UI_HTML).toContain('data-tab="metrics">Metrics</a>')
  })

  test("the start-time anomaly is a muted warning, not a hidden point", () => {
    expect(UI_HTML).toContain('cls += " warn"')
    expect(UI_HTML).toContain(".mchart .pt.warn { fill: var(--amber); }")
  })

  test("a session that crosses the marker is muted and left out of both cohorts", () => {
    expect(UI_HTML).toContain('if (point.lastActivityAt >= markerAt) return "excluded"')
    expect(UI_HTML).toContain('return "excluded"')
  })

  test("the marker is posted with the raw directory, not the project key", () => {
    expect(UI_HTML).toContain(
      "body: JSON.stringify({ directory: state.metricsDirectory, ruleLabel: label })",
    )
    // the API wants sessions.directory: the project key would be a 404
    expect(UI_HTML).not.toContain("projectKey")
  })

  test("the marker control is the one with the rule_marker explainer", () => {
    // The record button carries the explainer on its own label: nesting the
    // explainer's <button> inside the control's <button> is invalid markup,
    // and the browser renders only the inner one.
    expect(UI_HTML).toContain('id="madd" data-issue="rule_marker"')
    expect(UI_HTML).toContain("'record marker</button>'")
    expect(UI_HTML).not.toContain('<button class="ghost" id="madd">' + " + ")
  })

  test("the record button's handler runs before the explainer stops the click", () => {
    // The explainer's document-level click handler calls stopPropagation(),
    // so a bubble-phase handler on the button would never run and the
    // marker would never be recorded.
    expect(UI_HTML).toContain('add.addEventListener("click", function () {')
    expect(UI_HTML).toContain("}, true);")
  })

  test("the before/after card is the one with the cohort explainer", () => {
    expect(UI_HTML).toContain('expl("cohort", "Before / after")')
  })

  test("each mean carries its own eligible-session count", () => {
    const view = UI_HTML.slice(UI_HTML.indexOf("function renderComparison"))
    expect(view).toContain("cost.sessions")
    expect(view).toContain("bombs.sessions")
  })

  test("a cohort with no eligible session shows no mean and no delta", () => {
    const view = UI_HTML.slice(UI_HTML.indexOf("function renderComparison"))
    // the server sends a null mean with zero sessions; the page prints an
    // em dash, and a null delta is printed as an em dash too
    expect(view).toContain("cost.value == null ? \"—\"")
    expect(view).toContain("d.totalCost == null ? \"—\"")
  })

  test("a mean of a count is rounded, not printed as a raw float", () => {
    // 4.461538461538462 says less than 4.46.
    expect(UI_HTML).toContain("function meanBombs(value)")
    expect(UI_HTML).toContain("String(Math.round(value * 100) / 100)")
  })

  test("a zoomed scale says so, so a narrow band is not read as the whole range", () => {
    const view = UI_HTML.slice(UI_HTML.indexOf("function chartSvg"))
    expect(view).toContain("scale zoomed")
    expect(view).toContain("var zoom = values.length > 1 && band < 0.25 && dataMin > 0;")
  })
})
