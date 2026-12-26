// A race on one picture, to show to others: what it says, before it is drawn.
import { carClass, type CarClass } from '../classes'
import { dateText, lapTime } from '../format'
import type { RaceRecord } from '../protocol'
import { parsePlan, type RacePlan } from '../strategy/plan'
import { driverColors } from './inputs'
import { bestLap, visits } from './recap'

/** Nobody is known at the wheel. */
const NOBODY = '#5b6b8c'

export interface Relay { driver: string | null; laps: number; color: string }
export interface Poster {
  track: string
  date: string
  class: CarClass | null
  /** The class place, or what is known instead. */
  place: string
  where: string
  laps: string
  stops: string
  best: { time: string; driver: string } | null
  /** Null when nothing was planned. */
  planned: Relay[] | null
  done: Relay[]
}

const steps = (ends: number[]) => ends.map((end, i) => end - (ends[i - 1] ?? 0))

/** The laps of each stint as they were planned, and who was to drive it. */
function plannedOf({ session, laps, stints, seal }: RaceRecord, plan: RacePlan): { driver: string | null; laps: number }[] | null {
  const frozen = plan.frozen.session === session.session_id ? plan.frozen.stints : {}
  if (seal?.opened && seal.plan) {
    // Alone at the wheel, it is no guess.
    const drivers = new Set(laps.map((l) => l.driver))
    const only = drivers.size === 1 ? [...drivers][0]! : null
    const before = stints.slice(0, -1).map((s) => s.last_lap).filter((lap) => lap <= seal.lap)
    return steps([...before, ...seal.plan.stops, seal.plan.laps]).map((n, i) => ({ driver: frozen[i]?.driver ?? only, laps: n }))
  }
  const each = stints.map((_, i) => frozen[i])
  return each.length && each.every((f) => f !== undefined) ? each.map((f) => ({ driver: f.driver, laps: f.laps })) : null
}

function placeOf({ result, laps }: RaceRecord): Pick<Poster, 'place' | 'where'> {
  const run = `${result?.laps ?? laps.length} tours`
  if (!result) return { place: run, where: 'résultat non gardé' }
  const cls = `en ${result.class}`
  if (result.finish_status >= 2) return { place: result.finish_status === 2 ? 'Abandon' : 'Disqualifié', where: `${cls}, au tour ${result.laps ?? laps.length}` }
  if (result.class_position === null) return { place: run, where: cls }
  const overall = result.position === null || result.cars === result.class_cars ? '' : ` · P${result.position} sur ${result.cars} au général`
  return { place: `P${result.class_position}`, where: `sur ${result.class_cars} ${cls}${overall}` }
}

export function posterOf(record: RaceRecord, members: string[]): Poster {
  const { session, laps, stints, result } = record
  const plan = parsePlan(record.plan)
  const colorOf = driverColors(plan, members)
  const best = bestLap(laps)
  return {
    track: session.track,
    date: dateText(session.started_at_ms),
    class: result && carClass(result.class),
    ...placeOf(record),
    laps: String(result?.laps ?? laps.length),
    // Coming in on the last lap is no stop.
    stops: String(visits(laps).filter((v) => v.lap < laps[laps.length - 1]!.lap).length),
    best: best && { time: lapTime(best.lap_time), driver: best.driver },
    planned: plannedOf(record, plan)?.map((r) => ({ ...r, color: r.driver === null ? NOBODY : colorOf(r.driver) })) ?? null,
    done: stints.map((s) => ({ driver: s.driver, laps: s.laps, color: colorOf(s.driver) })),
  }
}
