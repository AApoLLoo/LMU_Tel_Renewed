import { useSyncExternalStore } from 'react'
import type { LiveState, LiveStore } from './store'

/** Re-renders only when the selected value changes (Object.is): select a slice, not a new object. */
export function useLive<T>(store: LiveStore, selector: (s: LiveState) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()))
}
