import type { Controller, HttpRequest, HttpResponse } from "./protocols.ts"
import { ok } from "./protocols.ts"
import type { ListProjects } from "../../application/use-cases/list-projects.ts"
import type { Links, ProjectLinkView } from "../links.ts"

export type ProjectView = ProjectLinkView & {
  sessions: number
  steps: number
  cost: number
  tokens: number
  lastActivity: number
}

export type ProjectsResponse = {
  projects: ProjectView[]
}

export class ProjectsController implements Controller {
  private readonly listProjects: ListProjects
  private readonly links: Links

  constructor(listProjects: ListProjects, links: Links) {
    this.listProjects = listProjects
    this.links = links
  }

  matches(request: HttpRequest): boolean {
    return request.method === "GET" && request.path === "/api/projects"
  }

  async handle(): Promise<HttpResponse> {
    const projects = await this.listProjects.execute()
    const response: ProjectsResponse = {
      projects: projects.map((project) => {
        const link = this.links.projectLink(project.directory)
        return {
          key: link.key,
          name: link.name,
          directory: link.directory,
          path: link.path,
          url: link.url,
          sessions: project.sessions,
          steps: project.steps,
          cost: project.cost,
          tokens: project.tokens,
          lastActivity: project.lastActivity,
        }
      }),
    }
    return ok(response)
  }
}
