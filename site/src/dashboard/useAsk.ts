import { useCallback, useEffect, useState } from 'react'

/** The answer to `ask`, which must be stable: asked again when it changes. The last answer stays until the next one. */
export function useAsk<T>(ask: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let on = true
    ask().then((d) => {
      if (!on) return
      setData(d)
      setError(null)
    }).catch((e: unknown) => on && setError(e instanceof Error ? e.message : String(e)))
    return () => { on = false }
  }, [ask, attempt])
  return { data, error, setData, again: useCallback(() => setAttempt((n) => n + 1), []) }
}
