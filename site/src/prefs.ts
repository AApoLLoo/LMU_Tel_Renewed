// Display preferences, kept in this browser only. Written on a user's change, never per packet.
import { useCallback, useState } from 'react'

export type TabId = 'wall' | 'stints' | 'traces' | 'standings' | 'analysis' | 'control'

export interface Prefs {
  tab: TabId
  /** Classes shown in the timing; empty = all. */
  classFilter: string[]
}

const KEY = 'fbt.prefs'
const TABS: TabId[] = ['wall', 'stints', 'traces', 'standings', 'analysis', 'control']
/** Tab ids saved by earlier versions; the map is now part of the wall. */
const OLD_TABS: Record<string, TabId> = { strategy: 'wall', live: 'standings', telemetry: 'analysis', race: 'control', map: 'wall' }
export const DEFAULT_PREFS: Prefs = { tab: 'wall', classFilter: [] }

const tabOf = (raw: unknown): TabId =>
  TABS.includes(raw as TabId) ? (raw as TabId) : typeof raw === 'string' && OLD_TABS[raw] ? OLD_TABS[raw] : DEFAULT_PREFS.tab

export function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<keyof Prefs, unknown>>
    return {
      tab: tabOf(raw.tab),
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
