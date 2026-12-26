// A race kept by the server, told again: every car at any moment, and where the places around us were decided.
// Exact each time a car crosses the line; between two lines it runs evenly, its stops left out.
import { duration } from '../format'
import type { Field, FieldLap, FieldVehicle, RaceRecord } from '../protocol'
import type { Circuit } from '../views/map/track'
import { moments, type Moment } from './recap'
import { median } from './rivals'

const [GREEN, YELLOW, OVER] = [5, 6, 8]
/** Without a lap for this many of its laps before the end, a car is out. */
const OUT_LAPS = 2
/** Places from ours in the class where the fight for our place is looked for. */
const REACH = 2

interface Car {
  id: number
  vehicle: string
  class: string
  /** Laps done when it is first known. */
  first: number
  /** When it had done `first`, `first + 1`… laps, in session seconds. */
  ends: number[]
  /** By lap; none for a lap nobody saw. */
  laps: Map<number, FieldLap>
  /** Seen in the pits, in order. */
  pits: { from: number; to: number }[]
  stops: { lap: number; at: number }[]
  usualS: number
}

export interface Replay {
  record: RaceRecord
  from: number
  to: number
  us: Car
  cars: Car[]
  /** The race's count of our laps, less our own: the lap from the grid is none of ours. */
  shift: number
  at: (t: number) => Field
}

const keyOf = (x: { vehicle_id: number; vehicle: string }) => `${x.vehicle_id}|${x.vehicle}`
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

function carOf(laps: FieldLap[], record: RaceRecord): Car | null {
  const byLap = new Map(laps.map((l) => [l.lap, l]))
  const [lo, hi] = [Math.min(...byLap.keys()), Math.max(...byLap.keys())]
  const usualS = median(laps.flatMap((l) => (l.lap_time !== null && !l.pit ? [l.lap_time] : []))) ?? median(laps.flatMap((l) => (l.lap_time !== null ? [l.lap_time] : [])))
  const dated = [...byLap.values()].flatMap((l) => (l.end_s == null ? [] : [l.lap])).sort((a, b) => a - b)
  if (!dated.length || usualS === null) return null
  const took = (lap: number) => byLap.get(lap)?.lap_time ?? usualS
  const end = new Map(dated.map((lap) => [lap, byLap.get(lap)!.end_s!]))
  // From one known moment to the next, the laps in between share the time there was.
  dated.forEach((from, i) => {
    const to = dated[i + 1] ?? hi
    let whole = 0
    for (let lap = from + 1; lap <= to; lap++) whole += took(lap)
    const known = end.get(to)
    const scale = known === undefined || i === dated.length - 1 ? 1 : (known - end.get(from)!) / whole
    for (let lap = from + 1; lap < to || (lap === to && known === undefined); lap++) end.set(lap, end.get(lap - 1)! + took(lap) * scale)
  })
  for (let lap = dated[0]!; lap >= lo; lap--) end.set(lap - 1, end.get(lap)! - took(lap))
  const [{ vehicle_id: id, vehicle, class: cls }] = laps as [FieldLap]
  const stops = record.field.stops.filter((s) => s.vehicle_id === id && s.vehicle === vehicle)
  return {
    id, vehicle, class: cls, first: lo - 1, laps: byLap, usualS,
    ends: Array.from({ length: hi - lo + 2 }, (_, i) => end.get(lo - 1 + i)!),
    pits: stops.flatMap((s) => (s.pit_in_s !== null && s.pit_out_s !== null ? [{ from: s.pit_in_s, to: s.pit_out_s }] : [])).sort((a, b) => a.from - b.from),
    stops: stops.map((s) => ({ lap: s.lap, at: s.pit_out_s ?? end.get(clamp(s.lap, lo - 1, hi))! })),
  }
}

/** The stops within a lap, cut to it. */
const stopsIn = (c: Car, a: number, b: number) => c.pits.flatMap((p) => (p.to > a && p.from < b ? [{ from: Math.max(a, p.from), to: Math.min(b, p.to) }] : []))
const lengthOf = (spans: { from: number; to: number }[]) => spans.reduce((s, x) => s + x.to - x.from, 0)

/** Laps done, with the share of the one being run. */
function progress(c: Car, t: number): number {
  const { ends, first } = c
  if (t >= ends[ends.length - 1]!) return first + ends.length - 1
  let i = 0
  let after = ends.length - 1
  while (after - i > 1) {
    const mid = (i + after) >> 1
    if (ends[mid]! <= t) i = mid
    else after = mid
  }
  const [a, b] = [ends[i]!, ends[i + 1]!]
  if (t <= a) return first + i
  const moving = b - a - lengthOf(stopsIn(c, a, b))
  const done = t - a - lengthOf(stopsIn(c, a, t))
  return first + i + (moving > 0 ? Math.min(done / moving, 1 - 1e-9) : 0)
}

/** When a car was there; null before it is known. */
function timeAt(c: Car, p: number): number | null {
  const i = Math.floor(p) - c.first
  if (i < 0) return null
  const [a, b] = [c.ends[i], c.ends[i + 1]]
  if (a === undefined || b === undefined) return a ?? null
  const spans = stopsIn(c, a, b)
  let t = a + (p - Math.floor(p)) * (b - a - lengthOf(spans))
  for (const s of spans) if (t > s.from) t += s.to - s.from
  return t
}

/** The position `d` metres after the line. */
function pointAt(points: Circuit['points'], d: number): { x: number; z: number } {
  const i = points.findIndex((p) => p.d > d)
  if (i <= 0) return points[i < 0 ? points.length - 1 : 0]!
  const [a, b] = [points[i - 1]!, points[i]!]
  const k = (d - a.d) / (b.d - a.d)
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k }
}

/** Which car is ours, and how much its count of laps is ahead of our own. */
function findUs(cars: Map<string, FieldLap[]>, record: RaceRecord): { key: string; shift: number } | null {
  const known = record.result && keyOf(record.result)
  const votes = new Map<string, { key: string; shift: number; n: number }>()
  for (const [key, laps] of cars) {
    if (known && key !== known) continue
    const timed = new Map(laps.flatMap((l) => (l.lap_time === null ? [] : [[l.lap_time, l.lap] as const])))
    for (const l of record.laps) {
      const lap = l.lap_time === null ? undefined : timed.get(l.lap_time)
      if (lap === undefined) continue
      const shift = lap - l.lap
      const vote = votes.get(`${key}|${shift}`) ?? { key, shift, n: 0 }
      votes.set(`${key}|${shift}`, { ...vote, n: vote.n + 1 })
    }
  }
  const best = [...votes.values()].sort((a, b) => b.n - a.n)[0]
  if (known) return cars.has(known) ? { key: known, shift: best?.shift ?? 0 } : null
  return best ?? null
}

/** Null when the server did not keep the time of our laps: nothing is made up. */
export function replay(record: RaceRecord, circuit?: Circuit | null): Replay | null {
  const byCar = new Map<string, FieldLap[]>()
  for (const l of record.field.laps) {
    const key = keyOf(l)
    if (!byCar.has(key)) byCar.set(key, [])
    byCar.get(key)!.push(l)
  }
  const ours = findUs(byCar, record)
  if (!ours) return null
  const mine = byCar.get(ours.key)!
  if (mine.filter((l) => l.end_s != null).length * 2 < mine.length) return null
  const cars = [...byCar.values()].flatMap((laps) => carOf(laps, record) ?? [])
  const us = cars.find((c) => `${c.id}|${c.vehicle}` === ours.key)
  if (!us) return null

  const last = (c: Car) => c.ends[c.ends.length - 1]!
  const from = Math.min(...cars.map((c) => c.ends[0]!))
  const to = Math.max(...cars.map(last))
  const done = (c: Car) => c.first + c.ends.length - 1
  const winner = [...cars].sort((a, b) => done(b) - done(a) || last(a) - last(b))[0]!
  // The car saw the end of the race, not only its own.
  const over = record.result !== null && record.result.finish_status < 2
  const statusOf = (c: Car) => (c === us && record.result ? record.result.finish_status : over && last(c) >= last(winner) ? 1 : to - last(c) > OUT_LAPS * c.usualS ? 2 : 0)
  const lengthM = circuit?.points.length ? Math.max(...circuit.points.map((p) => p.d)) : null

  const at = (t: number): Field => {
    const rows = cars.filter((c) => c.ends[0]! <= t || c.first === 0).map((c) => ({ c, p: progress(c, t) }))
    // On the same count, the first one there is ahead.
    rows.sort((a, b) => b.p - a.p || c0(a.c, a.p) - c0(b.c, b.p))
    const inClass = new Map<string, number>()
    const vehicles = rows.map(({ c, p }, i): FieldVehicle => {
      const laps = Math.floor(p)
      const ended = t >= last(c)
      const inPits = !ended && c.pits.some((s) => s.from <= t && t < s.to)
      const run = [...c.laps.values()].filter((l) => l.lap <= laps)
      const times = run.flatMap((l) => (l.lap_time === null ? [] : [l.lap_time]))
      const now = c.laps.get(laps)
      const made = c.stops.filter((s) => s.at <= t)
      const place = (inClass.get(c.class) ?? 0) + 1
      inClass.set(c.class, place)
      const behind = (other: { c: Car; p: number } | undefined) => {
        if (!other || other.c === c) return { s: null, laps: null }
        const then = timeAt(other.c, p)
        return { s: then === null ? null : (ended ? last(c) : t) - then, laps: Math.floor(other.p - p + 1e-9) }
      }
      const [leader, next] = [behind(rows[0]), behind(rows[i - 1])]
      const distance = lengthM === null || ended ? null : (p - laps) * lengthM
      const where = distance === null ? null : pointAt(circuit!.points, distance)
      return {
        id: c.id, is_player: c === us, vehicle: c.vehicle, class: c.class,
        driver: (c.laps.get(ended ? laps : laps + 1) ?? now ?? [...c.laps.values()][0]!).driver,
        position: i + 1, class_position: place, laps,
        best_lap_s: times.length ? Math.min(...times) : null, last_lap_s: now?.lap_time ?? null, estimated_lap_s: c.usualS,
        gap_leader_s: leader.s, laps_behind_leader: leader.laps ?? 0, gap_next_s: next.s, laps_behind_next: next.laps ?? 0,
        lap_distance_m: distance, sector: 0, in_pits: inPits, in_garage: false, pit_state: 0,
        pit_stops: made.length, penalties: 0, stint_laps: laps - Math.max(0, ...made.map((s) => s.lap)), finish_status: ended ? statusOf(c) : 0,
        fuel_fraction: null, x: where?.x ?? null, z: where?.z ?? null, last_sectors_s: now?.sectors_s ?? [null, null, null], blue_flag: false, lap_start_s: null,
      }
    })
    const yellow = record.cautions.some((c) => c.from_s <= t && t < (c.to_s ?? Infinity))
    return {
      session: {
        kind: record.session.kind, track: record.session.track, track_length_m: lengthM, elapsed_s: t, end_s: null, remaining_s: null, max_laps: null,
        game_phase: yellow ? YELLOW : over && t >= to ? OVER : GREEN, yellow_flag_state: 0, sector_flags: [0, 0, 0], time_of_day_s: null, ambient_c: null, track_c: null,
        raining: null, cloud_coverage: null, wetness_avg: null, wetness_min: null, wetness_max: null, wind: null,
        track_limits_steps_per_point: null, track_limits_steps_per_penalty: null, grip_level: null,
      },
      vehicles,
    }
  }
  return { record, from, to, us, cars, shift: ours.shift, at }
}

/** When it reached its last whole lap. */
const c0 = (c: Car, p: number) => c.ends[Math.floor(p) - c.first]!

export interface Turn {
  /** On the race's count. */
  lap: number
  at_s: number
  won: boolean
  why: 'ours' | 'theirs' | 'track' | 'out'
}
export interface Judged {
  id: number
  driver: string
  /** In the class, at the end. */
  place: number
  /** The last time the order between us changed; null when it never did. */
  turn: Turn | null
  /** At each of our laps they did too; > 0: they are ahead. */
  gaps: { lap: number; at_s: number; gap: number }[]
}

const pitted = (c: Car, lap: number) => [lap - 1, lap].some((l) => c.laps.get(l)?.pit)

/** The cars that finished around us, and what put them there. */
export function judged(r: Replay): Judged[] {
  const { us } = r
  const end = r.at(r.to).vehicles.filter((v) => v.class === us.class)
  const mine = end.findIndex((v) => v.is_player)
  return end.flatMap((v, i) => {
    const them = r.cars.find((c) => c.id === v.id && c.vehicle === v.vehicle)!
    if (them === us || Math.abs(i - mine) > REACH) return []
    const gaps = us.ends.flatMap((at_s, k) => {
      const lap = us.first + k
      const their = them.ends[lap - them.first]
      return lap < 1 || their === undefined ? [] : [{ lap, at_s, gap: at_s - their }]
    })
    const ahead = i < mine
    const why = (lap: number, won: boolean): Turn['why'] => (won ? (pitted(them, lap) ? 'theirs' : 'track') : pitted(us, lap) ? 'ours' : 'track')
    const at = gaps.findLastIndex((g) => g.gap > 0 !== ahead)
    // Ahead of us as long as they ran, or the other way round.
    const turn = at < 0 ? null : at === gaps.length - 1 ? { lap: gaps[at]!.lap, at_s: gaps[at]!.at_s, won: !ahead, why: 'out' as const }
      : { lap: gaps[at + 1]!.lap, at_s: gaps[at + 1]!.at_s, won: !ahead, why: why(gaps[at + 1]!.lap, !ahead) }
    return [{ id: v.id, driver: v.driver, place: v.class_position!, turn, gaps }]
  })
}

const WHY: Record<Turn['why'], string> = { ours: 'pendant notre arrêt', theirs: 'pendant son arrêt', track: 'en piste', out: 'l’un des deux s’est arrêté pour de bon' }

export interface ReplayMoment extends Omit<Moment, 'kind'> { kind: Moment['kind'] | 'turn'; at_s: number }

/** In race order; the laps on our own count. */
export function momentsOf(r: Replay, rivals = judged(r)): ReplayMoment[] {
  const { record, us, shift } = r
  const endOf = (lap: number) => us.ends[clamp(lap + shift - us.first, 0, us.ends.length - 1)]!
  const lapAt = (t: number) => Math.floor(progress(us, t)) + 1 - shift
  const out: ReplayMoment[] = [
    ...record.cautions.map((c) => ({ kind: 'caution' as const, lap: lapAt(c.from_s), at_s: c.from_s, title: 'Neutralisation', text: c.to_s === null ? '' : duration(c.to_s - c.from_s) })),
    ...rivals.flatMap(({ driver, turn }) => (turn ? [{ kind: 'turn' as const, lap: turn.lap - shift, at_s: turn.at_s, title: `Place ${turn.won ? 'gagnée sur' : 'perdue face à'} ${driver}`, text: WHY[turn.why] }] : [])),
    ...moments(record.laps, []).map((m) => ({ ...m, at_s: endOf(m.lap) })),
  ]
  return out.sort((a, b) => a.at_s - b.at_s)
}
