// What the live state forgets and the pit wall needs: past cautions and our gaps lap after lap.
// Kept in this page's memory only: a reload starts again from now.
import { useEffect, useState } from 'react'
import type { GapSample } from '../engine/gapTrend'
import type { TyreSample } from '../engine/trends'
import type { Car } from '../protocol'
import type { LiveState, LiveStore } from './store'

export interface RaceHistory {
  /** In session seconds (`elapsed_s`); `to` is null while the caution runs. */
  cautions: { from: number; to: number | null }[]
  gapsAhead: GapSample[]
  gapsBehind: GapSample[]
  lastLap: number | null
  inCaution: boolean
  /** The cars the gap series are measured to: a new car starts a new series. */
  aheadId: number | null
  behindId: number | null
  /** Our tyres at each lap end, the last MAX_SAMPLES laps. */
  tyres: TyreSample[]
}

export const EMPTY_HISTORY: RaceHistory = { cautions: [], gapsAhead: [], gapsBehind: [], lastLap: null, inCaution: false, aheadId: null, behindId: null, tyres: [] }

const MAX_SAMPLES = 10
/** LMU game phase: full-course yellow. */
const CAUTION_PHASE = 6

const push = (list: GapSample[], lap: number, gap: number | null | undefined) =>
  gap == null ? list : [...list, { lap, gap }].slice(-MAX_SAMPLES)

const tyreSample = (lap: number, t: Car['tyres']): TyreSample =>
  ({ lap, surface: t.surface_c, carcass: t.carcass_c, inner: t.inner_layer_c, pressure: t.pressure_kpa, optimal: t.optimal_c })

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
    const near = (d: number) => (me.position != null ? s.field!.vehicles.find((v) => v.position === me.position! + d) : undefined)
    const ahead = near(-1)
    const behind = near(1)
    const aheadId = ahead?.id ?? null
    const behindId = behind?.id ?? null
    next = {
      ...next,
      lastLap: me.laps,
      aheadId,
      behindId,
      gapsAhead: push(aheadId === h.aheadId ? next.gapsAhead : [], me.laps, me.gap_next_s),
      gapsBehind: push(behindId === h.behindId ? next.gapsBehind : [], me.laps, behind?.gap_next_s),
      tyres: s.car ? [...next.tyres, tyreSample(me.laps, s.car.tyres)].slice(-MAX_SAMPLES) : next.tyres,
    }
  }
  return next
}

export function useRaceHistory(store: LiveStore): RaceHistory {
  const [history, setHistory] = useState(() => recordHistory(EMPTY_HISTORY, store.getState()))
  useEffect(() => store.subscribe(() => setHistory((h) => recordHistory(h, store.getState()))), [store])
  return history
}
