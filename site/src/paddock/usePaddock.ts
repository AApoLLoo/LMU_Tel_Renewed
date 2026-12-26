import { useCallback, useEffect, useRef, useState } from 'react'
import { SERVER_URL } from '../api/client'
import { useAuth } from '../api/useAuth'
import type { Garage, GarageVisit, PaddockState } from '../protocol'

const POLL_MS = 1000

export type Visited = Garage & { visit: GarageVisit }

/** Another garage's server, through the app of this PC. */
export const garageUrl = (id: string) => `${SERVER_URL}/pc/garages/${encodeURIComponent(id)}`

/** A garage as it was when it last answered: a race changes host, an app starts again. */
export function useVisited(now: Garage | undefined): Visited | null {
  const [last, setLast] = useState<Visited | null>(null)
  if (now?.visit && (now.visit !== last?.visit || now.live !== last.live)) setLast({ ...now, visit: now.visit })
  return last
}

/** The Paddock as the app of this PC sees it, asked again each second. */
export function usePaddock() {
  const { client } = useAuth()
  const [got, setGot] = useState<{ state: PaddockState; at: number } | null>(null)
  const [lost, setLost] = useState<string | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  // An answer asked before the last change is out of date.
  const turn = useRef(0)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      const at = turn.current
      try {
        const now = await client.paddock()
        if (stopped) return
        if (at === turn.current) setGot({ state: now, at: Date.now() })
        setLost(null)
      } catch (e) {
        if (stopped) return
        setLost(e instanceof Error ? e.message : String(e))
      }
      timer = setTimeout(ask, POLL_MS)
    }
    void ask()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [client])

  /** True when it was done. */
  const run = useCallback(async (action: () => Promise<PaddockState>) => {
    setRefused(null)
    turn.current++
    try {
      const now = await action()
      turn.current++
      setGot({ state: now, at: Date.now() })
      return true
    } catch (e) {
      setRefused(e instanceof Error ? e.message : String(e))
      return false
    }
  }, [])

  const state = got?.state ?? null
  /** `at`: when it answered. */
  return { state, at: got?.at ?? 0, error: refused ?? lost ?? state?.problem ?? null, run }
}
