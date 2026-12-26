import { vi } from 'vitest'

export interface Call { method: string; url: string; auth: string | null; body: unknown }

/** Replaces fetch with a router: `respond(method, path)` gives [status, json body]. */
export function mockFetch(respond: (method: string, path: string, body: unknown) => [number, unknown]) {
  const calls: Call[] = []
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    const body = init.body instanceof Blob ? init.body : init.body ? JSON.parse(String(init.body)) : undefined
    const headers = new Headers(init.headers)
    calls.push({ method, url, auth: headers.get('authorization'), body })
    const [status, json] = respond(method, new URL(url).pathname, body)
    return new Response(json === undefined ? null : JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fn)
  return calls
}
