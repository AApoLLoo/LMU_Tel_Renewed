// The site's WebSocket to the server: hello, events into the store, reconnection with backoff.
// The token travels only in the hello message, never in the URL.
import { SITE_PROTOCOL_VERSION, type SiteEvent, type SiteRejectReason, type SiteRequest } from '../protocol'
import type { LiveStore } from './store'

export interface WebSocketLike {
  send(data: string): void
  close(): void
  onopen: (() => void) | null
  onmessage: ((e: { data: unknown }) => void) | null
  onclose: (() => void) | null
}

export interface Connection {
  editStrategy(baseVersion: number, plan: unknown): void
  /** False when it could not be sent. */
  sendChat(text: string): boolean
  close(): void
}

const BACKOFF_S = [1, 2, 4, 8, 16, 30]

export function connectLive(opts: {
  url: string
  token: string
  teamId: string
  /** One screen among others: no laps nor history. */
  light?: boolean
  store: LiveStore
  onRejected: (reason: SiteRejectReason, message: string) => void
  makeSocket?: (url: string) => WebSocketLike
  now?: () => number
}): Connection {
  const { store, now = Date.now } = opts
  const makeSocket = opts.makeSocket ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike)
  let socket: WebSocketLike | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  let stopped = false
  let open = false

  const send = (req: SiteRequest) => socket?.send(JSON.stringify(req))

  const onEvent = (e: SiteEvent) => {
    switch (e.t) {
      case 'welcome':
        attempt = 0
        store.apply(e, now())
        store.setStatus('live')
        return
      case 'rejected':
        stopped = true
        store.setStatus('rejected')
        socket?.close()
        opts.onRejected(e.reason, e.message)
        return
      case 'strategy_conflict': {
        store.apply({ t: 'strategy', ...e.current }, now())
        const by = e.current.edited_by ?? 'un autre membre'
        store.setNotice(`Plan modifié par ${by} entre-temps : ta modification n'a pas été appliquée`, now())
        return
      }
      case 'error':
        store.setNotice(e.message, now())
        // It may be about the edit under way: the plan on screen stands again, and the next edit can go.
        store.apply({ t: 'strategy', ...store.getState().strategy }, now())
        return
      default:
        store.apply(e, now())
    }
  }

  const connect = () => {
    store.setStatus(attempt === 0 ? 'connecting' : 'reconnecting')
    const s = makeSocket(opts.url)
    socket = s
    s.onopen = () => {
      open = true
      send({ t: 'hello', protocol_version: SITE_PROTOCOL_VERSION, token: opts.token, team_id: opts.teamId, light: opts.light ?? false })
    }
    s.onmessage = (m) => {
      if (socket !== s || typeof m.data !== 'string') return
      let e: SiteEvent
      try {
        e = JSON.parse(m.data) as SiteEvent
      } catch {
        return // unreadable message: ignored
      }
      onEvent(e)
    }
    s.onclose = () => {
      if (socket !== s) return
      open = false
      socket = null
      if (stopped) return
      store.setStatus('reconnecting')
      const delay = BACKOFF_S[Math.min(attempt, BACKOFF_S.length - 1)]! * 1000
      attempt++
      timer = setTimeout(connect, delay)
    }
  }

  connect()

  return {
    editStrategy(baseVersion, plan) {
      if (!open) {
        store.setNotice("Hors ligne : ta modification n'a pas été envoyée", now())
        return
      }
      send({ t: 'strategy_edit', base_version: baseVersion, plan })
    },
    sendChat(text) {
      if (open) send({ t: 'chat_send', text })
      else store.setNotice("Hors ligne : ton message n'a pas été envoyé", now())
      return open
    },
    close() {
      stopped = true
      clearTimeout(timer)
      const s = socket
      socket = null
      s?.close()
      store.setStatus('idle')
    },
  }
}
