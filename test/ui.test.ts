import { describe, expect, test } from "bun:test"
import { UI_HTML, uiHtml } from "../src/presentation/pages/ui.ts"

// The dashboard page is one template string with an inline script, so these
// assertions read the generated markup and script text. They prove the page
// ships the right CSS and the right script; they cannot prove how the browser
// lays the page out. That was checked in a browser, not here.

describe("dashboard layout", () => {
  test("the grid column can shrink, so a wide table cannot push the page wider", () => {
    expect(UI_HTML).toContain("grid-template-columns: 300px minmax(0, 1fr)")
    expect(UI_HTML).not.toContain("grid-template-columns: 300px 1fr")
  })

  test("the sidebar stacks above the content on a narrow viewport", () => {
    expect(UI_HTML).toContain("@media (max-width: 760px)")
    expect(UI_HTML).toMatch(/@media \(max-width: 760px\)[\s\S]*grid-template-columns: minmax\(0, 1fr\)/)
  })

  test("the app takes the space the header leaves, so the document does not scroll twice", () => {
    expect(UI_HTML).toContain("display: flex; flex-direction: column; height: 100vh")
    expect(UI_HTML).toContain("flex: 1; min-height: 0")
    // the old hard-coded header height is gone
    expect(UI_HTML).not.toContain("height: calc(100vh - 44px)")
  })

  test("wide tables scroll inside their own box", () => {
    expect(UI_HTML).toContain(".tablewrap { overflow-x: auto;")
  })

  test("a long signature wraps instead of stretching the table", () => {
    expect(UI_HTML).toContain("overflow-wrap: anywhere")
  })
})

describe("dashboard script", () => {
  test("the waterfall wraps its table so it cannot widen the document", () => {
    expect(UI_HTML).toContain('<div class="tablewrap"><table class="wf">')
  })

  test("the waterfall caps the tool calls it draws and counts the rest", () => {
    expect(UI_HTML).toContain("var TOOLS_PER_STEP = 20;")
    expect(UI_HTML).toContain("var shown = tools.slice(0, TOOLS_PER_STEP);")
    expect(UI_HTML).toContain("more tool call")
  })

  test("the deltas index is built once per render, not inside the turn loop", () => {
    // the index must be built before the segment loop, and the build inside
    // the turn loop must be gone
    const buildIndex = UI_HTML.indexOf('(a.delta.deltas || []).forEach(function (d) { deltas[d.toolID] = d; });')
    const segmentLoop = UI_HTML.indexOf("segs.forEach(function (seg, si)")
    const turnLoop = UI_HTML.indexOf("seg.turns.forEach(function (turn, i)")
    expect(buildIndex).toBeGreaterThan(-1)
    expect(segmentLoop).toBeGreaterThan(-1)
    expect(turnLoop).toBeGreaterThan(-1)
    expect(buildIndex).toBeLessThan(segmentLoop)
    expect(buildIndex).toBeLessThan(turnLoop)
    expect(UI_HTML.match(/deltas\[d\.toolID\] = d;/g)?.length).toBe(1)
  })

  test("the dead compaction filter is gone", () => {
    expect(UI_HTML).not.toContain("si === segs.length - 1 || true")
  })

  test("a failed fetch shows an error instead of the placeholder", () => {
    expect(UI_HTML).toContain("could not analyze sessions: ")
    expect(UI_HTML).toContain("could not load sessions: ")
    expect(UI_HTML).toContain("could not load session: ")
  })

  test("every loadSessions call site handles the rejection", () => {
    // loadSessions re-throws after showing the error in the sidebar, so
    // each caller has to catch it: an unhandled rejection would be an
    // unhandled promise in the console on every failed fetch.
    const callSites = UI_HTML.split("\n").filter((line) => /^\s*loadSessions\(\)\.then/.test(line))
    expect(callSites).toHaveLength(3)
    // two of them catch on the same line; the boot path catches on the line
    // after its multi-line .then(...)
    const sameLineCatches = callSites.filter((line) => line.includes(".catch")).length
    expect(sameLineCatches).toBe(2)
    expect(UI_HTML).toContain("}).catch(function (err) {\n    $(\"main\").innerHTML = '<div class=\"empty\">could not load sessions: '")
  })

  test("the success column prints an em dash when the rate is unknown", () => {
    expect(UI_HTML).toContain("r.successRate != null ? Math.round(100 * r.successRate) + '%' : \"—\"")
  })

  test("the routing table shows the context and price columns and both notes", () => {
    expect(UI_HTML).toContain("<th>ctx/step</th>")
    expect(UI_HTML).toContain("<th>$/M tok</th>")
    expect(UI_HTML).toContain("r.priceNote")
    expect(UI_HTML).toContain("r.contextNote")
    // the old single flag is gone
    expect(UI_HTML).not.toContain("r.flag")
  })

  test("the git tag says the snapshot was taken at the end of a run", () => {
    // GitRoiEngine.handle() snapshots on session.idle AND on
    // session.execution.succeeded/.failed/.interrupted, so "at idle" was wrong.
    expect(UI_HTML).toContain("file(s) touched at run end")
    expect(UI_HTML).not.toContain("file(s) touched at idle")
  })

  test("long labels are truncated by the CSS, with the full text in a title", () => {
    // the trap worst example and the heatmap label are no longer sliced
    expect(UI_HTML).not.toContain('(t.worstExample || "").slice(0, 70)')
    expect(UI_HTML).not.toContain('.slice(0, 22))')
    expect(UI_HTML).toContain('class="soft wrap" title="')
    expect(UI_HTML).toContain('class="hcell" href="')
    expect(UI_HTML).toContain('title="' + "' + esc(label) + '\"")
    expect(UI_HTML).toContain("text-overflow: ellipsis")
  })
})

describe("the route table is injected", () => {
  test("the page ships the route table, not the placeholder", () => {
    const html = uiHtml()
    expect(html).not.toContain("__TT_ROUTES__")
    expect(html).toContain('"session":"/session/"')
  })
})
