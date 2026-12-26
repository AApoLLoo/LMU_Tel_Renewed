// A garage of the Paddock in my own race: who it is, and how we compare. All of it is read in my own standings,
// which the game shows to everyone; nothing more comes from them.
import { gapTrend, type GapSample } from '../engine/gapTrend'
import { classStintLaps, median, nextStop, rivalStints, type NextStopGuess } from '../engine/rivals'
import { seconds, WAITING } from '../format'
import type { Field, FieldHistory, FieldLap, FieldVehicle, GarageLive } from '../protocol'

/** The two PCs do not read the race's clock at the same moment. */
const SAME_CLOCK_S = 10
const PACE_LAPS = 5
/** Fewer laps than this are no pace. */
const MIN_PACE_LAPS = 3
const CURVE_LAPS = 30

export function rivalOf(live: GarageLive | null, field: Field | null): { v: FieldVehicle; sameClass: boolean } | null {
  const me = field?.vehicles.find((v) => v.is_player)
  if (!live?.driver || !field || !me) return null
  const s = field.session
  if (s.track !== live.track || s.kind !== live.kind || s.remaining_s === null || live.remaining_s === null || Math.abs(s.remaining_s - live.remaining_s) > SAME_CLOCK_S) return null
  const v = field.vehicles.find((o) => !o.is_player && o.driver === live.driver && o.class === live.class)
  return v ? { v, sameClass: v.class === me.class } : null
}

export interface Side {
  v: FieldVehicle
  /** Median of the last laps without a stop. */
  paceS: number | null
  /** Without a time when nobody saw it. */
  stops: { lap: number; seconds: number | null }[]
  sinceStop: number | null
  /** On its own lap count. */
  next: NextStopGuess | null
}
export interface DuelReading {
  me: Side
  them: Side
  /** > 0: they are ahead. Null when we are not on the same lap. */
  gapS: number | null
  /** > 0: laps they are ahead by. */
  lapsApart: number
  /** The gap after each lap we both finished, the last one being today's. */
  curve: GapSample[]
  /** Since the last stop of either; < 0 per lap: we gain on them. */
  trend: ReturnType<typeof gapTrend>
}

/** "12.4 s devant": where they are, seen from my car. */
export function apart({ gapS, lapsApart }: Pick<DuelReading, 'gapS' | 'lapsApart'>): string {
  if (lapsApart !== 0) return `${Math.abs(lapsApart)} tour${Math.abs(lapsApart) > 1 ? 's' : ''} ${lapsApart > 0 ? 'devant' : 'derrière'}`
  return gapS === null ? WAITING : `${seconds(Math.abs(gapS))} ${gapS > 0 ? 'devant' : 'derrière'}`
}

const of = (h: FieldHistory, v: FieldVehicle) => h.laps.filter((l) => l.vehicle_id === v.id && l.vehicle === v.vehicle)

function side(v: FieldVehicle, h: FieldHistory): Side {
  const clean = of(h, v).filter((l) => !l.pit && l.lap_time !== null).sort((a, b) => a.lap - b.lap).slice(-PACE_LAPS)
  const stints = rivalStints(h, v.id, v.vehicle, v.laps ?? 0)
  return {
    v,
    paceS: clean.length >= MIN_PACE_LAPS ? median(clean.map((l) => l.lap_time!)) : null,
    stops: stints.filter((s) => s.done).map((s) => ({ lap: s.toLap, seconds: s.stopS })),
    sinceStop: v.stint_laps,
    next: nextStop(stints, classStintLaps(h, v.class)),
  }
}

/** Back from today's gap, lap after lap, as far as both lap times are known. */
function curveOf(gapS: number, me: FieldVehicle, them: FieldVehicle, mine: Map<number, FieldLap>, theirs: Map<number, FieldLap>): GapSample[] {
  let lap = Math.min(me.laps ?? 0, them.laps ?? 0)
  let gap = gapS
  const curve = [{ lap, gap }]
  while (curve.length < CURVE_LAPS) {
    const [a, b] = [mine.get(lap)?.lap_time, theirs.get(lap)?.lap_time]
    if (a == null || b == null) break
    gap -= a - b
    curve.unshift({ lap: --lap, gap })
  }
  return curve
}

/** `them`: their car's id in my standings. */
export function readDuel(field: Field, history: FieldHistory, them: number): DuelReading | null {
  const me = field.vehicles.find((v) => v.is_player)
  const other = field.vehicles.find((v) => v.id === them)
  if (!me || !other) return null
  const [myLaps, theirLaps] = [me.laps_behind_leader, other.laps_behind_leader]
  const known = myLaps !== null && theirLaps !== null
  const lapsApart = known ? myLaps - theirLaps : 0
  const gapS = known && lapsApart === 0 && me.gap_leader_s !== null && other.gap_leader_s !== null ? me.gap_leader_s - other.gap_leader_s : null
  const byLap = (v: FieldVehicle) => new Map(of(history, v).map((l) => [l.lap, l]))
  const [mine, theirs] = [byLap(me), byLap(other)]
  const curve = gapS === null ? [] : curveOf(gapS, me, other, mine, theirs)
  const stopped = curve.findLastIndex(({ lap }) => mine.get(lap)?.pit || theirs.get(lap)?.pit)
  return { me: side(me, history), them: side(other, history), gapS, lapsApart, curve, trend: gapTrend(curve.slice(Math.max(0, stopped))) }
}
