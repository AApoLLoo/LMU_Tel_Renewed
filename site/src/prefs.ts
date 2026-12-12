// Display preferences, kept in this browser only. Written on a user's change, never per packet.
import { useCallback, useState } from 'react'

export type TabId = 'strategy' | 'telemetry' | 'live' | 'race' | 'map'

export interface Prefs {
  tab: TabId
  /** The driver column's width on large screens. */
  wideDriverColumn: boolean
  /** Classes shown in the timing; empty = all. */
  classFilter: string[]
}

const KEY = 'fbt.prefs'
const TABS: TabId[] = ['strategy', 'telemetry', 'live', 'race', 'map']
export const DEFAULT_PREFS: Prefs = { tab: 'strategy', wideDriverColumn: false, classFilter: [] }

export function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<keyof Prefs, unknown>>
    return {
      tab: TABS.includes(raw.tab as TabId) ? (raw.tab as TabId) : DEFAULT_PREFS.tab,
      wideDriverColumn: raw.wideDriverColumn === true,
      classFilter: Array.isArray(raw.classFilter) ? raw.classFilter.filter((c): c is string => typeof c === 'string') : [],
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState(loadPrefs)
  const update = useCallback((patch: Partial<Prefs>) => {
    // From storage, not this copy: another screen may have changed another preference.
    const next = { ...loadPrefs(), ...patch }
    localStorage.setItem(KEY, JSON.stringify(next))
    setPrefs(next)
  }, [])
  return [prefs, update]
}
