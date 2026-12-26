import { useCallback, useEffect, useRef, useState } from 'react'
import type { Seal } from '../protocol'

const POLL_MS = 10_000

/** The seal of my garage, asked again now and then: undefined until it is known. `load` is stable, or null when there is nobody to ask. */
export function useSeal(load: (() => Promise<Seal | null>) | null) {
  const [seal, setSeal] = useState<Seal | null>()
  // An answer asked before a change is out of date.
  const turn = useRef(0)
  const ask = useCallback(async () => {
    if (!load) return
    const mine = ++turn.current
    const now = await load().catch(() => undefined)
    if (mine === turn.current && now !== undefined) setSeal(now)
  }, [load])
  useEffect(() => {
    void ask()
    const timer = setInterval(ask, POLL_MS)
    return () => clearInterval(timer)
  }, [ask])
  return { seal, ask }
}
