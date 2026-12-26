// What the live state forgets and the pit wall needs: past cautions and our gaps lap after lap.
// Kept in this page's memory only: after a reload, the server tells the cautions again; the rest starts from now.
import { useEffect, useState } from 'react'
import type { GapSample } from '../engine/gapTrend'
import type { TyreSample } from '../engine/trends'
import type { Car } from '../protocol'
import type { LiveState, LiveStore } from './store'

export interface RaceHistory {
  /** The session this history belongs to: another one starts from nothing. */
  session: string | null
  /** In session seconds (`elapsed_s`); `to` is null while the caution runs; `lap` is the one we were on. */
  cautions: { from: number; to: number | null; lap: number }[]
  /** Session time our car was seen entering the pits, while it is there. */
  pitSince: number | null
  gapsAhead: GapSample[]
  gapsBehind: GapSample[]
  lastLap: number | null
  inCaution: boolean
  /** What the server told of the cautions, already taken into account. */
  told: LiveState['cautions']
  /** The cars the gap series are measured to: a new car starts a new series. */
  aheadId: number | null
  behindId: number | null
  /** Our tyres at each lap end, the last MAX_SAMPLES laps. */
  tyres: TyreSample[]
}

export const EMPTY_HISTORY: RaceHistory = { session: null, pitSince: null, cautions: [], gapsAhead: [], gapsBehind: [], lastLap: null, inCaution: false, told: null, aheadId: null, behindId: null, tyres: [] }

const MAX_SAMPLES = 10
/** LMU game phase: full-course yellow. */
export const CAUTION_PHASE = 6

const push = (list: GapSample[], lap: number, gap: number | null | undefined) =>
  gap == null ? list : [...list, { lap, gap }].slice(-MAX_SAMPLES)

const tyreSample = (lap: number, t: Car['tyres']): TyreSample =>
  ({ lap, surface: t.surface_c, carcass: t.carcass_c, inner: t.inner_layer_c, pressure: t.pressure_kpa, optimal: t.optimal_c })

export function recordHistory(before: RaceHistory, s: LiveState): RaceHistory {
  const id = s.session?.session_id ?? null
  const h = before.session === id ? before : { ...EMPTY_HISTORY, session: id }
  const session = s.field?.session
  if (!session) return h
  let next = h
  const caution = session.game_phase === CAUTION_PHASE
  const at = session.elapsed_s ?? 0
  const me = s.field!.vehicles.find((v) => v.is_player)
  const pitSince = me?.in_pits && !me.in_garage ? (h.pitSince ?? at) : null
  if (pitSince !== h.pitSince) next = { ...next, pitSince }
  if (s.cautions && s.cautions !== h.told) {
    // The lap we were on is the first that ended after it, or else the one we are on.
    const ours = s.fieldHistory.laps.filter((l) => l.vehicle_id === me?.id && l.vehicle === me.vehicle)
    const lapAt = (t: number) => ours.find((l) => l.end_s !== null && l.end_s > t)?.lap ?? (me?.laps ?? 0) + 1
    const cautions = s.cautions.map((c) => ({ from: c.from_s, to: c.to_s, lap: lapAt(c.from_s) }))
    next = { ...next, told: s.cautions, cautions, inCaution: cautions.at(-1)?.to === null }
  }
  if (caution && !next.inCaution) next = { ...next, inCaution: true, cautions: [...next.cautions, { from: at, to: null, lap: (me?.laps ?? 0) + 1 }] }
  if (!caution && next.inCaution) {
    next = { ...next, inCaution: false, cautions: next.cautions.map((c, i) => (i === next.cautions.length - 1 ? { ...c, to: at } : c)) }
  }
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
