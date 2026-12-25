// Display preferences, kept in this browser only. Written on a user's change, never per packet.
import { useCallback, useState } from 'react'
import { isAlone } from './solo'

export type TabId = 'wall' | 'training' | 'stints' | 'traces' | 'standings' | 'analysis' | 'control' | 'setup' | 'recap'

export interface Prefs {
  tab: TabId
  /** Classes shown in the timing; empty = all. */
  classFilter: string[]
  /** Telemetry channels drawn, by id. */
  channels: string[]
}

const KEY = 'nmfs.prefs'
const TABS: TabId[] = ['wall', 'training', 'stints', 'traces', 'standings', 'analysis', 'control', 'setup', 'recap']
/** Tab ids saved by earlier versions; the map is now part of the wall. */
const OLD_TABS: Record<string, TabId> = { strategy: 'wall', live: 'standings', telemetry: 'analysis', race: 'control', map: 'wall' }
export const DEFAULT_PREFS: Prefs = { tab: 'wall', classFilter: [], channels: ['speed_kmh', 'throttle', 'brake', 'tyre_carcass_c'] }

/** Alone, one practises; with a team, one races. */
const firstTab = (): TabId => (isAlone() ? 'training' : DEFAULT_PREFS.tab)
const strings = (raw: unknown, or: string[]) => (Array.isArray(raw) ? raw.filter((c): c is string => typeof c === 'string') : or)
const tabOf = (raw: unknown): TabId =>
  TABS.includes(raw as TabId) ? (raw as TabId) : typeof raw === 'string' && OLD_TABS[raw] ? OLD_TABS[raw] : firstTab()

export function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<keyof Prefs, unknown>>
    return {
      tab: tabOf(raw.tab),
      classFilter: strings(raw.classFilter, DEFAULT_PREFS.classFilter),
      channels: strings(raw.channels, DEFAULT_PREFS.channels),
    }
  } catch {
    return { ...DEFAULT_PREFS, tab: firstTab() }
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
