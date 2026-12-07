import { describe, expect, test } from "bun:test"
import {
  Links,
  UI_ROUTES,
  isUiRoute,
  parseRoute,
  projectIdentity,
  projectKey,
  projectName,
} from "../src/presentation/links.ts"

describe("canonical link shapes", () => {
  test("a path names the view it shows", () => {
    expect(parseRoute("/")).toEqual({ kind: "root" })
    expect(parseRoute("/overview")).toEqual({ kind: "overview" })
    expect(parseRoute("/metrics")).toEqual({ kind: "metrics" })
    expect(parseRoute("/session/ses_123")).toEqual({ kind: "session", sessionID: "ses_123" })
    expect(parseRoute("/project/tokentrail-1a2b3c4d")).toEqual({ kind: "project", key: "tokentrail-1a2b3c4d" })
  })

  test("the metrics route is a page", () => {
    expect(isUiRoute("/metrics")).toBe(true)
    // a trailing slash or a query string does not change the view
    expect(parseRoute("/metrics/")).toEqual({ kind: "metrics" })
    expect(parseRoute("/metrics?directory=/work/demo")).toEqual({ kind: "metrics" })
    // the metrics API is not a page
    expect(isUiRoute("/api/metrics")).toBe(false)
    expect(isUiRoute("/api/metrics/markers")).toBe(false)
  })

  test("a trailing slash or a query string does not change the view", () => {
    expect(parseRoute("/session/ses_123/")).toEqual({ kind: "session", sessionID: "ses_123" })
    expect(parseRoute("/session/ses_123?tab=cost")).toEqual({ kind: "session", sessionID: "ses_123" })
    expect(parseRoute("/overview/")).toEqual({ kind: "overview" })
  })

  test("a percent-encoded session id is decoded", () => {
    expect(parseRoute("/session/a%2Fb")).toEqual({ kind: "session", sessionID: "a/b" })
  })

  test("api paths and unknown paths are not pages", () => {
    expect(isUiRoute("/api/sessions")).toBe(false)
    expect(isUiRoute("/api/sessions/ses_1")).toBe(false)
    expect(isUiRoute("/nope")).toBe(false)
    expect(isUiRoute("/sessions/ses_1")).toBe(false)
    expect(isUiRoute("/session/")).toBe(false)
  })

  test("a malformed escape is not a page", () => {
    expect(isUiRoute("/session/%E0%A4%A")).toBe(false)
  })
})

describe("project identity", () => {
  test("the name is the last path segment, slugged", () => {
    expect(projectName("/Users/fsodano/work/tokentrail")).toBe("tokentrail")
    expect(projectName("/Users/fsodano/work/My Project!")).toBe("my-project")
    expect(projectName("/")).toBe("project")
  })

  test("the key is stable, readable and separates same-named projects", () => {
    const a = projectKey("/Users/fsodano/work/tokentrail")
    expect(a).toBe(projectKey("/Users/fsodano/work/tokentrail"))
    expect(a.startsWith("tokentrail-")).toBe(true)
    expect(a).not.toBe(projectKey("/Users/fsodano/work/other/tokentrail"))
  })

  test("a session's project is its directory, or its project id", () => {
    expect(projectIdentity({ directory: "/work/demo" })).toBe("/work/demo")
    expect(projectIdentity({ projectID: "proj_1" })).toBe("proj_1")
    expect(projectIdentity({ directory: "/work/demo", projectID: "proj_1" })).toBe("/work/demo")
    expect(projectIdentity({})).toBeUndefined()
  })
})

describe("Links", () => {
  const links = new Links("http://localhost:4319")

  test("links are built from the route table", () => {
    expect(links.sessionPath("ses_1")).toBe(UI_ROUTES.session + "ses_1")
    expect(links.sessionUrl("ses_1")).toBe("http://localhost:4319/session/ses_1")
    expect(links.overviewUrl()).toBe("http://localhost:4319/overview")
    expect(links.metricsUrl()).toBe("http://localhost:4319/metrics")
  })

  test("a session id with a slash stays inside one path segment", () => {
    expect(links.sessionUrl("a/b")).toBe("http://localhost:4319/session/a%2Fb")
  })

  test("a project link carries its identity and its URLs", () => {
    const project = links.projectLink("/work/demo")
    expect(project?.key).toBe(projectKey("/work/demo"))
    expect(project?.name).toBe("demo")
    expect(project?.path).toBe(UI_ROUTES.project + projectKey("/work/demo"))
    expect(project?.url).toBe("http://localhost:4319/project/" + projectKey("/work/demo"))
  })

  test("a session without a project has no project link", () => {
    expect(links.projectLinkFor({})).toBeUndefined()
    expect(links.projectLinkFor({ directory: "/work/demo" })?.directory).toBe("/work/demo")
  })

  test("the base url has no trailing slash", () => {
    expect(new Links("http://localhost:4319/").base).toBe("http://localhost:4319")
  })
})
