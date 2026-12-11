import { useEffect, useState, useSyncExternalStore } from 'react'
import type { LiveState, LiveStore } from './store'

/** Re-renders only when the selected value changes (Object.is): select a slice, not a new object. */
export function useLive<T>(store: LiveStore, selector: (s: LiveState) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()))
}

/**
 * The whole state, read at most every `ms`: for screens that compute from many slices (strategy),
 * so 20 Hz car packets do not redraw them each time. Unchanged state does not re-render.
 */
export function useSampled(store: LiveStore, ms = 500): LiveState {
  const [state, setState] = useState(store.getState)
  useEffect(() => {
    const t = setInterval(() => setState(store.getState()), ms)
    return () => clearInterval(t)
  }, [store, ms])
  return state
}
