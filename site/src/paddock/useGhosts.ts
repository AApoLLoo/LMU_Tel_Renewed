import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../api/useAuth'
import type { BestLap, GhostList } from '../protocol'

const POLL_MS = 3000

/** The laps left in the Paddock, asked again now and then. */
export function useGhosts() {
  const { client } = useAuth()
  const [list, setList] = useState<GhostList | null>(null)
  const [error, setError] = useState<string | null>(null)
  // An answer asked before the last change is out of date.
  const turn = useRef(0)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      const at = turn.current
      const now = await client.ghosts().catch(() => null)
      if (stopped) return
      if (now && at === turn.current) setList(now)
      timer = setTimeout(ask, POLL_MS)
    }
    void ask()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [client])

  /** True when it was done. */
  const run = useCallback(async (action: () => Promise<GhostList>) => {
    setError(null)
    turn.current++
    try {
      const now = await action()
      turn.current++
      setList(now)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }, [])

  /** Leaves one of my recorded laps, as a challenge or as an answer to one. */
  const send = useCallback((best: BestLap, of: string | null) => run(async () => {
    const lap = await client.lap(best.session_id, best.lap)
    return client.leaveLap({ of, track: best.track, class: best.class, vehicle: best.vehicle, lap })
  }), [client, run])
  const withdraw = useCallback((id: string) => run(() => client.withdrawLap(id)), [client, run])
  return useMemo(() => ({ list, error: error ?? list?.problem ?? null, send, withdraw }), [list, error, send, withdraw])
}

/** My best recorded laps, those of my garage as it is now; null until they are known. */
export function useBests(team: string | null): BestLap[] | null {
  const { client } = useAuth()
  const [bests, setBests] = useState<BestLap[] | null>(null)
  useEffect(() => {
    if (team === null) return
    let on = true
    client.bests(team).then((all) => on && setBests(all)).catch(() => on && setBests([]))
    return () => { on = false }
  }, [client, team])
  return bests
}
