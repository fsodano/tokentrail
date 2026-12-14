import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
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

describe("the header cannot leave a button on a line of its own", () => {
  // The defect: the header was a wrapping flex row with the title, the meta
  // line, a spacer and three buttons as separate items. When the row ran
  // out of room the flex algorithm broke between the buttons, and the last
  // one landed alone on a second row at the left edge, which read as a
  // stray button. The buttons now share one container that never breaks,
  // and the meta line is the part that gives way.

  test("the three buttons share one container that cannot break", () => {
    expect(UI_HTML).toContain('<span class="actions">')
    const actions = UI_HTML.match(/<span class="actions">([\s\S]*?)<\/span>/)?.[1]
    expect(actions).toBeDefined()
    expect(actions!.match(/<button class="ghost"/g)).toHaveLength(3)
    // the buttons are inside the container, not beside it
    expect(UI_HTML).not.toMatch(/<span class="actions"><\/span>\s*<button/)
  })

  test("the actions container does not shrink, so a button never loses its width", () => {
    const rule = UI_HTML.match(/header \.actions \{[^}]*\}/)?.[0]
    expect(rule).toBeDefined()
    expect(rule!).toContain("flex: 0 0 auto")
  })

  test("the header does not wrap at the default width", () => {
    const rule = UI_HTML.match(/header \{[^}]*\}/)?.[0]
    expect(rule).toBeDefined()
    expect(rule!).toContain("flex-wrap: nowrap")
  })

  test("the meta line gives way instead of pushing a button down", () => {
    // it shrinks and ends in an ellipsis rather than wrapping to its own row
    const rule = UI_HTML.match(/header \.meta \{[^}]*\}/)?.[0]
    expect(rule).toBeDefined()
    expect(rule!).toContain("min-width: 0")
    expect(rule!).toContain("text-overflow: ellipsis")
    expect(rule!).toContain("white-space: nowrap")
  })

  test("on a narrow viewport the title takes one row and the buttons the next", () => {
    expect(UI_HTML).toMatch(
      /@media \(max-width: 760px\)[\s\S]*header h1 \{ flex: 1 1 100%; \}[\s\S]*header \.actions \{ flex: 1 1 100%; justify-content: flex-end; \}/,
    )
  })

  test("the spacer that pushed the buttons right is gone", () => {
    // the meta line's flex-grow does that job now
    expect(UI_HTML).not.toContain("header .spacer")
    expect(UI_HTML).not.toContain('class="spacer"')
  })
})

describe("the waterfall table cannot collapse a column", () => {
  // The defect: the tool-call row puts the tool name and its input summary in
  // the first cell, which was the only shrinkable cell in a table whose other
  // cells are all nowrap. In a pane narrower than the table the browser
  // squeezed that cell to its minimum-content width, and overflow-wrap:
  // anywhere lets a minimum-content width be a single character, so the
  // signature printed one character per line in a row thousands of pixels
  // tall. The fix is a min-width on the signature cell plus a table that
  // keeps its content width; the overflow then scrolls inside .tablewrap.

  test("the signature cell keeps a minimum width, so it cannot collapse", () => {
    const rule = UI_HTML.match(/table\.wf td\.sig \{[^}]*\}/)?.[0]
    expect(rule).toBeDefined()
    const minWidth = rule!.match(/min-width:\s*(\d+)px/)?.[1]
    expect(minWidth).toBeDefined()
    // 200px is the floor: below it the tool name and summary stop being
    // readable, which is the defect in another form.
    expect(Number(minWidth)).toBeGreaterThanOrEqual(200)
  })

  test("the waterfall table keeps the width its columns need", () => {
    // Without min-width: max-content the table shrinks to fit the pane and
    // the deficit lands on the one shrinkable column.
    const rule = UI_HTML.match(/table\.wf \{[^}]*\}/)?.[0]
    expect(rule).toBeDefined()
    expect(rule!).toContain("min-width: max-content")
  })

  test("the signature cell still wraps its text and stays bounded", () => {
    const rule = UI_HTML.match(/table\.wf td\.sig \{[^}]*\}/)?.[0]
    expect(rule!).toContain("white-space: normal")
    expect(rule!).toContain("overflow-wrap: anywhere")
    expect(rule!).toContain("max-width: 420px")
  })

  test("the wrapper scrolls the table sideways instead of widening the page", () => {
    expect(UI_HTML).toContain(".tablewrap { overflow-x: auto; max-width: 100%; }")
  })

  test("the signature has a column of its own, so the step column stays narrow", () => {
    // The signature shares column one with the step number unless it spans
    // two columns: a shared column is as wide as its widest cell, which
    // pushed every step number into a 220px column.
    expect(UI_HTML).toContain('<td class="left sig" colspan="2">')
    // the tool row still fills the eight columns of the table exactly; a
    // cell with no colspan attribute spans one column.
    const row = UI_HTML.match(/<tr class="tool"><td class="left sig" colspan="2">[\s\S]*?<\/tr>/)?.[0]
    expect(row).toBeDefined()
    const cells = [...row!.matchAll(/<td\b([^>]*)>/g)].map((m) => {
      const attr = (m[1] ?? "").match(/colspan="(\d+)"/)?.[1]
      return attr ? Number(attr) : 1
    })
    expect(cells).toEqual([2, 1, 3, 2])
    expect(cells.reduce((a, b) => a + b, 0)).toBe(8)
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
    expect(UI_HTML).toContain('class="hcell-link" href="')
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

describe("the page's inline script", () => {
  // The page is one template string with an inline script, so a stray quote
  // in a copy string can break the whole page: the script fails to parse and
  // nothing renders. The string assertions above cannot see that; parsing
  // the script can.
  test("the script parses, so the page runs at all", () => {
    const scripts = [...UI_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "")
    const app = scripts.find((s) => s.includes("routeFromLocation"))
    expect(app).toBeDefined()
    // `new Function` parses the body without running it.
    expect(() => new Function(app!)).not.toThrow()
  })
})

// The issue explainer: the sheet in docs/ is the source of truth for the
// wording, and the page embeds the same copy as JSON. These assertions read
// the shipped script; they cannot prove how the browser places the tip or
// the panel. That was checked in a browser, not here.

const SHEET = readFileSync(new URL("../docs/issue-explainer-copy.md", import.meta.url), "utf8")

/** The copy map at the end of the sheet: the fenced block, parsed as JSON. */
function sheetCopyMap(): Record<string, { label: string; tooltip: string; explain: string }> {
  const block = SHEET.match(/```js\n([\s\S]*?)\n```/)
  expect(block).not.toBeNull()
  expect(block?.[1]).toBeDefined()
  return JSON.parse(block![1]!)
}

/** The copy the page embeds in its inline script. */
function embeddedCopyMap(): Record<string, { label: string; tooltip: string; explain: string }> {
  const m = UI_HTML.match(/var ISSUES = (\{.*\});/)
  expect(m).not.toBeNull()
  expect(m?.[1]).toBeDefined()
  return JSON.parse(m![1]!)
}

/** The keys the page wires to a label, as the script declares them. */
function pageKeys(): string[] {
  const m = UI_HTML.match(/var ISSUE_KEYS = \[([^\]]*)\]/)
  expect(m).not.toBeNull()
  expect(m?.[1]).toBeDefined()
  return JSON.parse("[" + m![1]! + "]")
}

describe("the issue explainer copy", () => {
  test("the sheet's copy map is strict JSON, so the page can embed it", () => {
    // every key quoted, no trailing comma, no comment: JSON.parse is the
    // check, and it has to accept the block as it stands in the sheet
    const map = sheetCopyMap()
    expect(Object.keys(map).length).toBe(31)
    for (const [key, entry] of Object.entries(map)) {
      expect(typeof entry.label).toBe("string")
      expect(typeof entry.tooltip).toBe("string")
      expect(typeof entry.explain).toBe("string")
      expect(entry.label.length).toBeGreaterThan(0)
      expect(entry.tooltip.length).toBeGreaterThan(0)
      expect(entry.explain.length).toBeGreaterThan(0)
      expect(key).toMatch(/^[a-z_]+$/)
    }
  })

  test("the page embeds exactly the sheet's copy map", () => {
    // the sheet is the source of truth: if a rule changes and the sheet is
    // not updated in the same pull request, this fails
    expect(embeddedCopyMap()).toEqual(sheetCopyMap())
  })

  test("every key the page uses exists in the sheet", () => {
    const sheet = sheetCopyMap()
    for (const key of pageKeys()) {
      expect(Object.keys(sheet)).toContain(key)
    }
  })

  test("the metrics keys are wired to labels on the metrics view", () => {
    // rule_marker, cohort and first_observed describe the metrics view:
    // the marker control, the before/after card and the x-axis label.
    const sheet = sheetCopyMap()
    for (const key of ["rule_marker", "cohort", "first_observed"]) {
      expect(Object.keys(sheet)).toContain(key)
      expect(pageKeys()).toContain(key)
    }
  })
})

describe("the issue explainer interaction", () => {
  test("the copy is a constant in the page's inline script", () => {
    expect(UI_HTML).toContain("var ISSUES = ")
    expect(UI_HTML).toContain("var ISSUE_KEYS = [")
  })

  test("the tip and the panel exist", () => {
    expect(UI_HTML).toContain('tipEl.id = "issue-tip"')
    expect(UI_HTML).toContain('tipEl.setAttribute("role", "tooltip")')
    expect(UI_HTML).toContain('panelEl.id = "issue-panel"')
    expect(UI_HTML).toContain('panelEl.setAttribute("role", "dialog")')
    expect(UI_HTML).toContain('panelEl.setAttribute("aria-labelledby", "issue-panel-label")')
  })

  test("the panel can be closed with its button, with Escape and from outside", () => {
    expect(UI_HTML).toContain('panelEl.querySelector(".ip-close").onclick = function () { closePanel(); }')
    expect(UI_HTML).toContain('aria-label="close explanation"')
    expect(UI_HTML).toContain('if (e.key !== "Escape" && e.key !== "Esc") return;')
    expect(UI_HTML).toContain("if (panelOpen) { e.preventDefault(); closePanel(); }")
    expect(UI_HTML).toContain("if (panelOpen && !panelEl.contains(e.target)) closePanel();")
  })

  test("the tip waits a moment and is anchored to the pointer", () => {
    expect(UI_HTML).toContain("var TIP_DELAY_MS = 220;")
    expect(UI_HTML).toContain("tipTimer = setTimeout(function () { tipTimer = null; showTip(el, x, y); }, TIP_DELAY_MS);")
    expect(UI_HTML).toContain("tipEl.style.left = left + \"px\"")
    expect(UI_HTML).toContain("tipEl.style.top = top + \"px\"")
  })

  test("the tip does not flicker when the pointer moves into it", () => {
    // the tip takes pointer events, so the pointer can travel from the label
    // into the tip; and moving back into the label keeps it
    expect(UI_HTML).toContain("if (to && tipEl && (to === tipEl || tipEl.contains(to))) { tipOver = true; return; }")
    expect(UI_HTML).toContain("if (to && tipTarget && tipTarget.contains(to)) return;")
  })

  test("every explainable label is a real button with the right aria", () => {
    // a button is reachable by keyboard and announced as a button: a span
    // with a click handler is neither
    expect(UI_HTML).toContain('<button type="button" class="expl"')
    expect(UI_HTML).toContain('data-issue="\' + key + \'"')
    expect(UI_HTML).toContain('aria-haspopup="dialog"')
    expect(UI_HTML).toContain('aria-describedby="issue-desc-\' + key + \'"')
    expect(UI_HTML).toContain('<button type="button" class="expl expl-dot"')
    // the heatmap dot is a button too, and it names the smell it marks
    expect(UI_HTML).toContain('aria-label="\' + esc(k) + \'">')
  })

  test("the click on a label opens the panel and does not navigate", () => {
    expect(UI_HTML).toContain("e.preventDefault();")
    expect(UI_HTML).toContain("e.stopPropagation();")
    expect(UI_HTML).toContain("openPanel(el);")
  })

  test("the panel is headed with the label the page shows", () => {
    // the sheet's label is the canonical name; a label the page fills in (a
    // routing note carries the observed ratio) passes the visible text, and a
    // sheet label that lists several variants (the empty states) takes the
    // one that was clicked
    expect(UI_HTML).toContain('data-label="')
    expect(UI_HTML).toContain('el.getAttribute("data-label") || entry.label')
    expect(UI_HTML).toContain('expl("routing_price_note", "▲ " + esc(r.priceNote), "▲ " + r.priceNote)')
    expect(UI_HTML).toContain('expl("routing_context_note", "▲ " + esc(r.contextNote), "▲ " + r.contextNote)')
    expect(UI_HTML).toContain('label.indexOf(" / ") === -1 ? label : html.replace(/<[^>]*>/g, "")')
  })

  test("the panel is sized in viewport units, so it cannot widen the page", () => {
    expect(UI_HTML).toContain("width: min(560px, calc(100vw - 24px))")
    expect(UI_HTML).toContain("#issue-panel { position: fixed;")
  })

  // The three metrics keys are wired to real labels on the metrics view:
  // the marker control, the before/after card and the x-axis caption. A key
  // in the sheet that no label uses is copy nobody can reach.
  test("the rule marker explainer is on the marker control", () => {
    expect(UI_HTML).toContain('expl("rule_marker", "rule marker")')
    // The record button carries the explainer as its own data-issue, so the
    // label is not a button inside a button.
    expect(UI_HTML).toContain('id="madd" data-issue="rule_marker"')
  })

  test("the two attributions have their own explainers", () => {
    // The routing table and the per-turn series measure the same money
    // differently, so each needs its own label.
    expect(UI_HTML).toContain('expl("routing_attribution", "whole-session attribution")')
    expect(UI_HTML).toContain('expl("per_turn_attribution", "per-turn attribution")')
  })

  test("every empty state the page renders is in the sheet's list", () => {
    // The sheet lists the strings the page renders when a panel is empty.
    // A page string that is not in the list is copy nobody can reach.
    const sheet = sheetCopyMap()
    const listed = sheet["empty_state"]?.label ?? ""
    for (const state of [
      "no steps recorded",
      "no data",
      "no per-turn spend recorded yet",
      "no repeated habits yet",
      "none detected — clean run",
      "no sizable tool outputs",
      "no carried tool outputs in the current window",
    ]) {
      expect(listed).toContain(state)
    }
    // and the page's own per-turn empty state is one of them
    expect(UI_HTML).toContain('expl("empty_state", "no per-turn spend recorded yet")')
  })

  test("the cohort explainer is on the before/after card", () => {
    expect(UI_HTML).toContain('expl("cohort"')
  })

  test("the first-observed explainer is the chart's x-axis label", () => {
    expect(UI_HTML).toContain(
      'expl("first_observed", "first observed activity", "first observed activity")',
    )
  })

  test("the x-axis label never says session start", () => {
    // The stored time is the first observation, not a verified start. The
    // copy mentions the phrase only to deny it, so the caption itself is
    // what has to be checked.
    const caption = UI_HTML.match(/expl\("first_observed", "([^"]*)"/)?.[1]
    expect(caption).toBe("first observed activity")
  })

  test("the keyboard gets the panel's close button and the label back", () => {
    expect(UI_HTML).toContain('panelEl.querySelector(".ip-close").focus();')
    expect(UI_HTML).toContain("if (lastFocused && document.contains(lastFocused)) lastFocused.focus();")
  })
})
