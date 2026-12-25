import type { Api } from '../api/client'
import type { LapUpload } from '../protocol'
import type { TraceSource } from './context'

/** `at` says who has a session, and under which name. */
export function traceSource(sessions: TraceSource['sessions'], at: (sessionId: string) => [Api, string]): TraceSource {
  // A recorded lap never changes: each is fetched once. shortcut: kept for the page's life, a few MB a long race; drop old ones if memory shows.
  const kept = new Map<string, Promise<LapUpload>>()
  return {
    sessions,
    laps(sessionId) {
      const [client, id] = at(sessionId)
      return client.sessionLaps(id)
    },
    lap(sessionId, lap) {
      const key = `${sessionId}|${lap}`
      let p = kept.get(key)
      if (!p) {
        const [client, id] = at(sessionId)
        p = client.lap(id, lap)
        p.catch(() => kept.delete(key))
        kept.set(key, p)
      }
      return p
    },
  }
}
