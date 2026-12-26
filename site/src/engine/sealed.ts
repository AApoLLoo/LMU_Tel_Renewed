// A plan put under seal, and how close the race came to it. Judged on the stops: a place depends on the others.
import type { Seal, SealedPlan } from '../protocol'
import { calculateStrategy, type StrategyInput } from './strategyEngine'

/** A race of 24 h is planned to its end. */
const LOOKAHEAD = 200

/** The stops still to make, or null while the end of the race is unknown. */
export function planOf(input: StrategyInput): SealedPlan | null {
  const { currentLap, raceTimeRemaining, avgLapTimeSeconds } = input
  if (avgLapTimeSeconds <= 0 || raceTimeRemaining <= 0) return null
  const data = calculateStrategy({ ...input, lookahead: LOOKAHEAD })
  // The plan counts the leader's laps: a slower class does not run them all.
  const laps = Math.min(data.totalLaps, Math.ceil(currentLap + raceTimeRemaining / avgLapTimeSeconds))
  if (!data.complete || laps <= currentLap) return null
  return { laps, stops: data.stints.filter((s) => !s.isDone).map((s) => s.endLap).filter((lap) => lap > currentLap && lap < laps) }
}

export interface Judged {
  planned: number[]
  done: number[]
  /** Stops made beyond those planned. */
  extra: number
  /** Laps between a stop and the one planned in its place. */
  meanGap: number | null
  lapsGap: number
}

/** Null while the plan is sealed. */
export function judge({ opened, plan, stops, laps }: Seal): Judged | null {
  if (!opened || !plan) return null
  const gaps = plan.stops.slice(0, stops.length).map((lap, i) => Math.abs(lap - stops[i]!))
  return {
    planned: plan.stops,
    done: stops,
    extra: stops.length - plan.stops.length,
    meanGap: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
    lapsGap: laps - plan.laps,
  }
}

const count = (n: number, one: string) => `${n || 'aucun'} ${one}${n > 1 ? 's' : ''}`
const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1)

function close(gap: number): string {
  const g = Math.round(gap * 10) / 10
  return g === 0 ? 'au tour près' : `à ${String(g).replace('.', ',')} tour${g >= 2 ? 's' : ''} près`
}

export function verdict(seal: Seal): string {
  const j = judge(seal)
  if (!j) return ''
  const [planned, done] = [j.planned.length, j.done.length]
  const stops = `${capital(count(planned, 'arrêt'))} prévu${planned > 1 ? 's' : ''}, ${count(done, 'fait')}`
  if (!seal.over) return `${stops} jusqu’ici.`
  const gap = j.extra === 0 && j.meanGap !== null ? `, ${close(j.meanGap)}` : ''
  const laps = j.lapsGap === 0 ? 'Autant de tours que prévu.' : `${count(Math.abs(j.lapsGap), 'tour')} de ${j.lapsGap > 0 ? 'plus' : 'moins'} que prévu.`
  return `${stops}${gap}. ${laps}`
}

/** The fairest plan first; `best` only when it beat another one. */
export function ranked<T extends { seal: Seal }>(all: T[]): { best: T | null; order: T[] } {
  const rows = all.map((x) => {
    const j = judge(x.seal)
    const told = j && (j.planned.length > 0 || j.done.length > 0)
    const group = !j ? 3 : !x.seal.over ? 2 : told ? 0 : 1
    return { x, key: [group, ...(j && group === 0 ? [Math.abs(j.extra), j.meanGap ?? Infinity, Math.abs(j.lapsGap)] : [])] }
  })
  const compare = (a: number[], b: number[]) => {
    const i = a.findIndex((v, k) => v !== b[k])
    return i < 0 ? 0 : a[i]! < b[i]! ? -1 : 1
  }
  rows.sort((a, b) => compare(a.key, b.key))
  const [first, second] = rows
  const best = first && second && second.key[0] === 0 && compare(first.key, second.key) < 0 ? first.x : null
  return { best, order: rows.map((r) => r.x) }
}
