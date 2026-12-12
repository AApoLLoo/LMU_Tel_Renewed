// What the live state forgets and the pit wall needs: past cautions and our gaps lap after lap.
// Kept in this page's memory only: a reload starts again from now.
import { useEffect, useState } from 'react'
import type { GapSample } from '../engine/gapTrend'
import type { LiveState, LiveStore } from './store'

export interface RaceHistory {
  /** In session seconds (`elapsed_s`); `to` is null while the caution runs. */
  cautions: { from: number; to: number | null }[]
  gapsAhead: GapSample[]
  gapsBehind: GapSample[]
  lastLap: number | null
  inCaution: boolean
}

export const EMPTY_HISTORY: RaceHistory = { cautions: [], gapsAhead: [], gapsBehind: [], lastLap: null, inCaution: false }

const MAX_SAMPLES = 10
/** LMU game phase: full-course yellow. */
const CAUTION_PHASE = 6

const push = (list: GapSample[], lap: number, gap: number | null | undefined) =>
  gap == null ? list : [...list, { lap, gap }].slice(-MAX_SAMPLES)

export function recordHistory(h: RaceHistory, s: LiveState): RaceHistory {
  const session = s.field?.session
  if (!session) return h
  let next = h
  const caution = session.game_phase === CAUTION_PHASE
  const at = session.elapsed_s ?? 0
  if (caution && !h.inCaution) next = { ...next, inCaution: true, cautions: [...next.cautions, { from: at, to: null }] }
  if (!caution && h.inCaution) {
    next = { ...next, inCaution: false, cautions: next.cautions.map((c, i) => (i === next.cautions.length - 1 ? { ...c, to: at } : c)) }
  }
  const me = s.field!.vehicles.find((v) => v.is_player)
  if (me?.laps != null && me.laps !== h.lastLap) {
    const behind = me.position != null ? s.field!.vehicles.find((v) => v.position === me.position! + 1) : undefined
    next = {
      ...next,
      lastLap: me.laps,
      gapsAhead: push(next.gapsAhead, me.laps, me.gap_next_s),
      gapsBehind: push(next.gapsBehind, me.laps, behind?.gap_next_s),
    }
  }
  return next
}

export function useRaceHistory(store: LiveStore): RaceHistory {
  const [history, setHistory] = useState(() => recordHistory(EMPTY_HISTORY, store.getState()))
  useEffect(() => store.subscribe(() => setHistory((h) => recordHistory(h, store.getState()))), [store])
  return history
}
