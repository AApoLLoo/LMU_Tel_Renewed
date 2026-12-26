// A second plan for the rain that the game forecasts: the followed one, cut where the tyres change.
// It says when to stop, not what it costs: nothing here knows the pace of a wet lap.
import type { LiveState } from '../live/store'
import type { ForecastNode } from '../protocol'
import type { RacePlan, StintConfig } from '../strategy/plan'
import { raceSettings } from './inputs'
import { onRainTyres } from './rainCall'
import { simulate, type ScenarioBase, type ScenarioPlan } from './scenario'
import { rainWindows } from './sky'

export interface RainPeriod {
  /** Seconds from now, or from the start before the race. */
  fromS: number
  toS: number
  /** The highest forecast in it, 0–1. */
  chance: number
}

/** The lap that ends with a change of tyres. */
export interface Switch { lap: number; atS: number; /** To rain tyres, or back to slicks. */ wet: boolean }

export function rainPeriods(forecast: ForecastNode[], durationS: number, elapsedS: number): RainPeriod[] {
  return rainWindows(forecast)
    .map((w) => ({
      fromS: w.from * durationS - elapsedS, toS: w.to * durationS - elapsedS,
      chance: Math.max(...forecast.filter((n) => n.start_fraction >= w.from && n.start_fraction < w.to).map((n) => (n.rain_chance ?? 0) / 100)),
    }))
    .filter((p) => p.toS > Math.max(0, p.fromS))
}

/** The rain to come in the race, being run or still to prepare; null until the game gives its forecast. */
export function raceRain(s: LiveState, plan: RacePlan): { periods: RainPeriod[]; onWets: boolean; /** The highest forecast of what is left, 0–1. */ highest: number } | null {
  const forecast = s.env?.forecast?.race ?? []
  if (!forecast.length) return null
  const session = s.field?.session.kind === 'race' ? s.field.session : null
  const durationS = raceSettings(s, plan).values.duration_h * 3600
  const elapsedS = session?.elapsed_s ?? 0
  const periods = rainPeriods(forecast, durationS, elapsedS)
  const left = forecast.filter((n, i) => (forecast[i + 1]?.start_fraction ?? 1) * durationS > elapsedS && n.start_fraction < 1)
  // Nobody starts a wet race on slicks.
  const onWets = session ? onRainTyres(s.car?.tyres.compound[0] ?? '') : periods.some((p) => p.fromS <= 0)
  return { periods, onWets, highest: Math.max(0, ...left.map((n) => (n.rain_chance ?? 0) / 100)) }
}

/** A stop this many laps from the change of weather does the change of tyres too. */
const NEAR_LAPS = 2

type Stints = Record<string, StintConfig>

export function wetPlan(b: ScenarioBase, followed: ScenarioPlan, periods: RainPeriod[], onWets: boolean): { stints: Stints; switches: Switch[] } {
  const play = (stints: Stints) => simulate(b, { ...followed, stints })
  const turns: { atS: number; wet: boolean }[] = []
  let wet = onWets
  const turn = (atS: number, to: boolean) => {
    if (to !== wet) turns.push({ atS: Math.max(0, atS), wet: to })
    wet = to
  }
  if (!periods.some((p) => p.fromS <= 0)) turn(0, false)
  for (const p of periods) {
    turn(p.fromS, true)
    if (p.toS < b.remainingS) turn(p.toS, false)
  }

  let stints: Stints = { ...followed.stints }
  const switches: Switch[] = []
  for (const { atS, wet: to } of turns) {
    const { stints: runs, lapEnds } = play(stints)
    const k = lapEnds.findIndex((end) => end >= atS)
    const lap = b.lap + k + 1
    const run = runs.find((s) => lap > s.from && lap <= s.to)
    if (k < 0 || !run) break
    const last = run === runs[runs.length - 1]
    let from = run.id + 1
    let at = lap
    if (!last && run.to - lap <= NEAR_LAPS) at = run.to
    else if (run.id > b.stint && lap - run.from <= NEAR_LAPS) [from, at] = [run.id, run.from]
    else if (lap < run.to) {
      // Those after the cut are each one stint later.
      const moved = Object.entries(stints).map(([id, cfg]) => [Number(id) > run.id ? Number(id) + 1 : id, cfg] as const)
      stints = { ...Object.fromEntries(moved), [run.id]: { ...stints[run.id], laps: lap - run.from }, [from]: { driver: run.driver } }
    } else break // The flag falls first.
    stints[from] = { ...stints[from], tyres: '4' }
    switches.push({ lap: at, atS: lapEnds[at - b.lap - 1] ?? atS, wet: to })
  }

  // Each stint to come on the tyres of the last change before it.
  for (const s of play(stints).stints) {
    if (s.id === b.stint) continue
    const on = switches.findLast((w) => w.lap <= s.from)?.wet ?? onWets
    const { wet: _wet, ...cfg } = stints[s.id] ?? {}
    stints[s.id] = on ? { ...cfg, wet: true } : cfg
  }
  return { stints, switches }
}
