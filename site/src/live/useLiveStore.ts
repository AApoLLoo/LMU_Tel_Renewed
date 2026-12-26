import { useEffect, useRef, useState } from 'react'
import type { SiteRejectReason } from '../protocol'
import { connectLive, type Connection, type WebSocketLike } from './connection'
import { createLiveStore } from './store'

export interface Rejected { reason: SiteRejectReason; message: string }

/** A live race, for as long as the component stays. A new pass connects again; what was received stays. */
export function useLiveStore({ url, token, teamId, light, retryMs, makeSocket }: {
  url: string
  /** Null: nothing to connect to. */
  token: string | null
  teamId: string
  light?: boolean
  /** Asks again this long after a refusal: a full garage empties. */
  retryMs?: number
  makeSocket?: (url: string) => WebSocketLike
}) {
  const [store] = useState(createLiveStore)
  const connection = useRef<Connection | null>(null)
  const [turn, setTurn] = useState(0)
  // Refused with this pass, on this try: another one is not refused yet.
  const at = `${url} ${teamId} ${token} ${turn}`
  const [said, setSaid] = useState<Rejected & { at: string } | null>(null)

  useEffect(() => {
    if (!token) return
    const c = connectLive({ url, token, teamId, light, store, makeSocket, onRejected: (reason, message) => setSaid({ reason, message, at }) })
    connection.current = c
    return () => c.close()
  }, [url, token, teamId, light, store, makeSocket, at])

  const rejected = said?.at === at ? said : null
  useEffect(() => {
    if (!rejected || !retryMs) return
    const t = setTimeout(() => setTurn((n) => n + 1), retryMs)
    return () => clearTimeout(t)
  }, [rejected, retryMs])
  return { store, connection, rejected }
}
