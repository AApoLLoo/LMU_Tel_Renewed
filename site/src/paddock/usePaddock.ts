import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../api/useAuth'
import type { PaddockState } from '../protocol'

const POLL_MS = 1000

/** The Paddock as the app of this PC sees it, asked again each second. */
export function usePaddock() {
  const { client } = useAuth()
  const [state, setState] = useState<PaddockState | null>(null)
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
        if (at === turn.current) setState(now)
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
      setState(now)
      return true
    } catch (e) {
      setRefused(e instanceof Error ? e.message : String(e))
      return false
    }
  }, [])

  return { state, error: refused ?? lost ?? state?.problem ?? null, run }
}
