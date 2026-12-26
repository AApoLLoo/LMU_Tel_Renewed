import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../api/useAuth'
import type { BestLap } from '../protocol'
import { useList } from './useList'

/** The laps left in the Paddock, asked again now and then. */
export function useGhosts() {
  const { client } = useAuth()
  const { list, error, run } = useList(client.ghosts)

  /** Leaves one of my recorded laps, as a challenge or as an answer to one. */
  const send = useCallback((best: BestLap, of: string | null) => run(async () => {
    const lap = await client.lap(best.session_id, best.lap)
    return client.leaveLap({ of, track: best.track, class: best.class, vehicle: best.vehicle, lap })
  }), [client, run])
  const withdraw = useCallback((id: string) => run(() => client.withdrawLap(id)), [client, run])
  return useMemo(() => ({ list, error, send, withdraw }), [list, error, send, withdraw])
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
