// Presentation protocol: controllers translate transport requests into use
// case calls and return plain JSON. No business logic lives here.

export type HttpRequest = {
  method: "GET" | "POST"
  path: string
  body?: unknown
  /** The request's query string, already parsed. */
  query: URLSearchParams
}

export type HttpResponse = {
  status: number
  json: unknown
}

export interface Controller {
  matches(request: HttpRequest): boolean
  handle(request: HttpRequest): Promise<HttpResponse>
}

export const ok = (json: unknown): HttpResponse => ({ status: 200, json })
export const notFound = (message: string): HttpResponse => ({ status: 404, json: { error: message } })
export const badRequest = (message: string): HttpResponse => ({ status: 400, json: { error: message } })
