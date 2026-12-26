import { useCallback, useEffect, useRef, useState } from 'react'

const POLL_MS = 3000

/** What the app of this PC keeps, asked again now and then. `ask` must be stable; a change answers with the whole of it. */
export function useList<T extends { problem: string | null }>(ask: () => Promise<T>) {
  const [list, setList] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  // An answer asked before the last change is out of date.
  const turn = useRef(0)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const again = async () => {
      const at = turn.current
      const now = await ask().catch(() => null)
      if (stopped) return
      if (now && at === turn.current) setList(now)
      timer = setTimeout(again, POLL_MS)
    }
    void again()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [ask])

  /** True when it was done. */
  const run = useCallback(async (action: () => Promise<T>) => {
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
  return { list, error: error ?? list?.problem ?? null, run }
}
