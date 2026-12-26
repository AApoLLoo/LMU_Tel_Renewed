// The race told once it is run (or so far): what happened and when, and a text to send to the team.
import { duration, lapTime } from '../format'
import type { Field, LapRecord } from '../protocol'
import type { DriverPace } from './driverPace'

/** LMU game phase: session over. */
const OVER_PHASE = 8

export const me = (f: Field | null) => f?.vehicles.find((v) => v.is_player)

/** The session is over, or our car has finished, retired or been disqualified. */
export const isOver = (f: Field | null) => !!f && (f.session.game_phase === OVER_PHASE || (me(f)?.finish_status ?? 0) > 0)

export interface Moment { lap: number; kind: 'best' | 'stop' | 'caution'; title: string; text: string }

const valid = (l: LapRecord) => !l.pit_lap && !l.invalidated && l.lap_time !== null && l.lap_time > 0

export const bestLap = (laps: LapRecord[]) =>
  laps.filter(valid).reduce<LapRecord | null>((best, l) => (best === null || l.lap_time! < best.lap_time! ? l : best), null)

export interface Visit { /** The one it began in. */ lap: number; stopS: number | null; /** The driver before, and after. */ from: string; to: string }

/** Our visits to the pits. With the line in the pit lane, two laps touch each: the one in and the one out, a single one with the stop. */
export function visits(laps: LapRecord[]): Visit[] {
  const out: Visit[] = []
  laps.forEach((l, i) => {
    if (!l.pit_lap) return
    const open = out[out.length - 1]
    if (open && l.lap === open.lap + 1 && (open.stopS === null || l.stationary_s === null)) open.stopS ??= l.stationary_s
    else out.push({ lap: l.lap, stopS: l.stationary_s, from: l.driver, to: laps[i + 1]?.driver ?? l.driver })
  })
  return out
}

/** Our stops, our best lap and the cautions, in race order. */
export function moments(laps: LapRecord[], cautions: { from: number; to: number | null; lap: number }[]): Moment[] {
  const out: Moment[] = visits(laps).map((v) => ({
    lap: v.lap, kind: 'stop' as const,
    title: v.to === v.from ? 'Arrêt au stand' : `${v.from} passe le volant à ${v.to}`,
    text: v.stopS === null ? '' : `${v.stopS.toFixed(0)} s à l'arrêt`,
  }))
  const best = bestLap(laps)
  if (best) out.push({ lap: best.lap, kind: 'best', title: `Meilleur tour, ${lapTime(best.lap_time)}`, text: best.driver })
  for (const c of cautions) out.push({ lap: c.lap, kind: 'caution', title: 'Neutralisation', text: c.to === null ? 'en cours' : duration(c.to - c.from) })
  return out.sort((a, b) => a.lap - b.lap)
}

export interface LapBar { lap: LapRecord; /** Seconds over the best lap; null: pit lap or no time. */ over: number | null; /** 0–1 */ height: number }

/** Each lap against the best one. Heights stop at the 95th percentile, so one slow lap does not flatten the others. */
export function lapBars(laps: LapRecord[]): LapBar[] {
  const best = bestLap(laps)?.lap_time ?? null
  const overOf = (l: LapRecord) => (best === null || l.pit_lap || !l.lap_time ? null : Math.max(0, l.lap_time - best))
  const all = laps.map(overOf).filter((v): v is number => v !== null).sort((a, b) => a - b)
  const top = Math.max(1, all[Math.floor(all.length * 0.95)] ?? 1)
  return laps.map((lap) => {
    const over = overOf(lap)
    return { lap, over, height: over === null ? 1 : Math.min(1, over / top) }
  })
}

export function recapText(p: { field: Field; laps: LapRecord[]; pace: DriverPace[]; driven: Record<string, number> }): string {
  const car = me(p.field)
  const best = bestLap(p.laps)
  const place = car?.position == null ? '' : ` : P${car.position}${car.class_position == null ? '' : `, P${car.class_position} de la classe`}`
  return [
    `${p.field.session.track}${place}${isOver(p.field) ? '' : ' (provisoire)'}`,
    [`${car?.laps ?? p.laps.length} tours`, car && `arrêts : ${car.pit_stops}`, best && `meilleur tour ${lapTime(best.lap_time)} par ${best.driver}`].filter(Boolean).join(' · '),
    ...p.pace.map((d) => `${d.driver} : ${duration(p.driven[d.driver] ?? 0)} au volant, moyenne ${lapTime(d.avg)}, meilleur ${lapTime(d.best)}`),
  ].join('\n')
}
