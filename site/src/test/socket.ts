import type { SiteEvent, SiteRequest } from '../protocol'
import type { WebSocketLike } from '../live/connection'

/** A WebSocket the test drives by hand. */
export class FakeSocket implements WebSocketLike {
  sent: SiteRequest[] = []
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  constructor(public url: string) {}
  send(data: string) { this.sent.push(JSON.parse(data) as SiteRequest) }
  close() { this.closed = true }
  open() { this.onopen?.() }
  receive(e: SiteEvent) { this.onmessage?.({ data: JSON.stringify(e) }) }
}

export function socketFactory() {
  const sockets: FakeSocket[] = []
  const make = (url: string) => {
    const s = new FakeSocket(url)
    sockets.push(s)
    return s
  }
  return { sockets, make }
}
