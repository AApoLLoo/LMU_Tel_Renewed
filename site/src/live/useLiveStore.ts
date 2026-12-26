import { useCallback, useEffect, useRef, useState } from 'react'
import type { SiteRejectReason } from '../protocol'
import { connectLive, type Connection, type WebSocketLike } from './connection'
import { createLiveStore } from './store'

export interface Rejected { reason: SiteRejectReason; message: string }

/** A live race, for as long as the component stays. A new pass connects again; what was received stays. */
export function useLiveStore({ url, token, teamId, light, makeSocket }: { url: string; token: string | null; teamId: string; light?: boolean; makeSocket?: (url: string) => WebSocketLike }) {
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

  const retry = useCallback(() => setTurn((t) => t + 1), [])
  return { store, connection, rejected: said?.at === at ? said : null, retry }
}
