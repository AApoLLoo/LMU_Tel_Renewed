// What a year of driving came to, from the sessions kept and the laps left in the Paddock.
import type { GhostList, SeasonSession } from '../protocol'
import { contests } from './challenges'

const PODIUM = 3

export interface Year {
  year: number
  drivenS: number
  /** The most time first. */
  drivers: { driver: string; drivenS: number }[]
  /** Those whose end is known. */
  started: number
  finished: number
  /** In the class, like the wins. */
  podiums: number
  wins: number
  /** Races whose result was not kept: before it was, or left before the end. */
  unknown: number
  /** The latest first. */
  races: SeasonSession[]
}

/** 0: the session ended while the car was running. */
export const finished = (s: SeasonSession) => s.result !== null && s.result.finish_status < 2
const yearOf = (ms: number) => new Date(ms).getFullYear()

/** The latest year first. `live`: the session being driven, which is no race of the past yet. */
export function seasons(sessions: SeasonSession[], live: string | null): Year[] {
  const driven = sessions.filter((s) => s.drivers.length > 0)
  return [...new Set(driven.map((s) => yearOf(s.started_at_ms)))].sort((a, b) => b - a).map((year) => {
    const own = driven.filter((s) => yearOf(s.started_at_ms) === year)
    const hours = new Map<string, number>()
    for (const d of own.flatMap((s) => s.drivers)) hours.set(d.driver, (hours.get(d.driver) ?? 0) + d.driven_s)
    const races = own.filter((s) => s.kind === 'race' && (s.session_id !== live || s.result !== null)).sort((a, b) => b.started_at_ms - a.started_at_ms)
    const places = races.filter(finished).flatMap((s) => s.result!.class_position ?? [])
    return {
      year,
      drivenS: [...hours.values()].reduce((a, b) => a + b, 0),
      drivers: [...hours].map(([driver, drivenS]) => ({ driver, drivenS })).sort((a, b) => b.drivenS - a.drivenS),
      started: races.filter((s) => s.result !== null).length,
      finished: races.filter(finished).length,
      podiums: places.filter((p) => p <= PODIUM).length,
      wins: places.filter((p) => p === 1).length,
      unknown: races.filter((s) => s.result === null).length,
      races,
    }
  })
}

export interface Friend { pc: string; name: string; points: number; /** Challenges won. */ wins: number }

/** One point for each friend beaten in each challenge of the year; the most first. */
export function friendPoints(list: GhostList, year: number): Friend[] {
  const friends = new Map<string, Friend>()
  for (const { challenge, laps } of contests(list)) {
    if (yearOf(challenge.at_ms) !== year || laps.length < 2) continue
    laps.forEach((g, i) => {
      const f = friends.get(g.pc) ?? { pc: g.pc, name: g.name, points: 0, wins: 0 }
      friends.set(g.pc, { ...f, points: f.points + laps.length - 1 - i, wins: f.wins + Number(i === 0) })
    })
  }
  return [...friends.values()].sort((a, b) => b.points - a.points || b.wins - a.wins)
}
