// Canonical URLs for the dashboard. One module owns the path shapes so the
// server, the embedded UI page and API clients (the OpenChamber companion)
// never disagree about where a session, a project or the overview lives.
//
// The UI page is a string of inline JavaScript, so it cannot import this
// module: the route table is injected into the page instead (see `uiHtml`).

/** Route prefixes. Injected into the UI page so both sides build the same paths. */
export const UI_ROUTES = {
  session: "/session/",
  project: "/project/",
  overview: "/overview",
  metrics: "/metrics",
} as const

export type UiRoute =
  | { kind: "root" }
  | { kind: "session"; sessionID: string }
  | { kind: "project"; key: string }
  | { kind: "overview" }
  | { kind: "metrics" }
  | { kind: "unknown" }

/** Strip the query and any trailing slash: `/session/abc/` -> `/session/abc`. */
function normalize(path: string): string {
  const clean = (path.split("?")[0] ?? "/").replace(/\/+$/, "")
  return clean === "" ? "/" : clean
}

function decode(value: string): string | undefined {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

/** Which dashboard page a URL path shows. `unknown` means "not a page". */
export const parseRoute = (path: string): UiRoute => {
  const clean = normalize(path)
  if (clean === "/") return { kind: "root" }
  // API paths are never pages: they must keep returning JSON.
  if (clean.startsWith("/api/")) return { kind: "unknown" }
  if (clean === UI_ROUTES.overview) return { kind: "overview" }
  if (clean === UI_ROUTES.metrics) return { kind: "metrics" }
  if (clean.startsWith(UI_ROUTES.session)) {
    const sessionID = decode(clean.slice(UI_ROUTES.session.length))
    return sessionID ? { kind: "session", sessionID } : { kind: "unknown" }
  }
  if (clean.startsWith(UI_ROUTES.project)) {
    const key = decode(clean.slice(UI_ROUTES.project.length))
    return key ? { kind: "project", key } : { kind: "unknown" }
  }
  return { kind: "unknown" }
}

/** True when the server should answer this path with the dashboard page. */
export const isUiRoute = (path: string): boolean => parseRoute(path).kind !== "unknown"

/**
 * The project a session belongs to: the working directory it ran in, falling
 * back to the runtime's project id when the directory was never recorded.
 */
export const projectIdentity = (session: { directory?: string; projectID?: string }): string | undefined =>
  session.directory || session.projectID

/** Display name for a project directory: its last path segment, slugged. */
export const projectName = (directory: string): string => {
  const parts = directory.split(/[\\/]/).filter(Boolean)
  const base = parts[parts.length - 1] ?? directory
  const slug = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return slug || "project"
}

/** FNV-1a, 32 bit: a short stable digest of a path. */
const fnv1a = (value: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, "0")
}

/**
 * The URL-safe identity of a project: `tokentrail-1a2b3c4d`. The slug keeps
 * the link readable, the digest keeps two projects with the same directory
 * name apart, and both stay stable across restarts.
 */
export const projectKey = (directory: string): string => `${projectName(directory)}-${fnv1a(directory)}`

/** A link to something in the dashboard: the path on this server, and its URL. */
export type LinkView = {
  /** Server-relative path, e.g. `/session/abc`. */
  path: string
  /** Absolute URL, e.g. `http://localhost:4319/session/abc`. */
  url: string
}

/** A link to a project, plus the identity the path is built from. */
export type ProjectLinkView = LinkView & {
  key: string
  name: string
  directory: string
}

/** Builds the canonical links. One instance per server; the base URL is fixed. */
export class Links {
  private readonly baseUrl: string

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "")
  }

  /** The server's canonical origin, e.g. `http://localhost:4319`. */
  get base(): string {
    return this.baseUrl
  }

  sessionPath(sessionID: string): string {
    return UI_ROUTES.session + encodeURIComponent(sessionID)
  }

  sessionUrl(sessionID: string): string {
    return this.baseUrl + this.sessionPath(sessionID)
  }

  projectPath(key: string): string {
    return UI_ROUTES.project + encodeURIComponent(key)
  }

  projectUrl(key: string): string {
    return this.baseUrl + this.projectPath(key)
  }

  overviewPath(): string {
    return UI_ROUTES.overview
  }

  overviewUrl(): string {
    return this.baseUrl + this.overviewPath()
  }

  metricsPath(): string {
    return UI_ROUTES.metrics
  }

  metricsUrl(): string {
    return this.baseUrl + this.metricsPath()
  }

  /** The link to a project, built from the directory that identifies it. */
  projectLink(directory: string): ProjectLinkView {
    const key = projectKey(directory)
    return {
      key,
      name: projectName(directory),
      directory,
      path: this.projectPath(key),
      url: this.projectUrl(key),
    }
  }

  /** The link to a session's project, when the session belongs to one. */
  projectLinkFor(session: { directory?: string; projectID?: string }): ProjectLinkView | undefined {
    const directory = projectIdentity(session)
    return directory ? this.projectLink(directory) : undefined
  }
}
