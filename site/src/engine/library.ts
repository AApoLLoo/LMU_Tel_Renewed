// Every setup driven, with where and how fast; and what is needed to make another from a file of the game.
import type { DrivenRun, GameSetup, SetupValue } from '../protocol'
import { carName, cleanLaps, weather } from './progress'
import { median } from './rivals'
import { isSetup } from './setup'

export interface KnownSetup {
  id: string
  track: string
  car: string
  class: string
  weather: 'dry' | 'wet' | null
  /** The game's file with the same notches, else a run's name; null: neither. */
  name: string | null
  file: GameSetup | null
  setup: SetupValue[]
  bestS: number
  medianS: number
  /** Clean ones. */
  laps: number
  /** Last driven. */
  at_ms: number
}

/** All that the run and the file both know is at the same notch. */
function same(file: GameSetup, setup: SetupValue[]): boolean {
  const notch = new Map(file.notches.map((n) => [n.key, n.value]))
  const both = setup.filter((s) => notch.has(s.key))
  return both.length >= MIN_KNOWN && both.every((s) => notch.get(s.key) === s.value)
}

/** The runs with the same settings, circuit, car and weather together; the fastest first. */
export function library(runs: DrivenRun[], files: GameSetup[]): KnownSetup[] {
  const groups = new Map<string, DrivenRun[]>()
  for (const r of runs) {
    if (!r.setup.length) continue
    const notches = r.setup.filter(isSetup).map((s) => `${s.key}=${s.value}`).sort()
    const id = [r.track, carName(r.vehicle), weather(r), ...notches].join('|')
    groups.set(id, [...(groups.get(id) ?? []), r])
  }
  return [...groups].flatMap(([id, of]) => {
    const laps = of.flatMap((r) => cleanLaps(r.laps_s))
    if (!laps.length) return []
    const last = of.reduce((a, b) => (b.at_ms > a.at_ms ? b : a))
    const setup = last.setup.filter(isSetup)
    const file = files.find((f) => same(f, setup)) ?? null
    return [{
      id, track: last.track, car: carName(last.vehicle), class: last.class, weather: weather(last), file, setup,
      name: file?.name ?? (of.find((r) => r.name)?.name || null),
      bestS: Math.min(...laps), medianS: median(laps)!, laps: laps.length, at_ms: last.at_ms,
    }]
  }).sort((a, b) => a.bestS - b.bestS)
}

/** Settings a run and a file need in common before they can be told to be of one car. */
const MIN_KNOWN = 10
/** The game writes the same text for the same notch of one car, but for a few. */
const SAME_TEXTS = 0.7

/** A run with the car of this file: only it knows how far each setting goes. The game never names the car itself, so its texts tell. */
export function runLike(file: GameSetup, runs: DrivenRun[]): DrivenRun | null {
  const notch = new Map(file.notches.map((n) => [n.key, n]))
  let found: { run: DrivenRun; texts: number } | null = null
  for (const run of runs) {
    const both = run.setup.filter(isSetup).flatMap((s) => { const n = notch.get(s.key); return n ? [{ s, n }] : [] })
    const equal = both.filter(({ s, n }) => s.value === n.value)
    const texts = equal.filter(({ s, n }) => s.text === n.text).length
    if (equal.length < MIN_KNOWN || texts < equal.length * SAME_TEXTS || both.some(({ s, n }) => n.value < s.min || n.value > s.max)) continue
    if (!found || texts > found.texts) found = { run, texts }
  }
  return found?.run ?? null
}

/** What the game shows for each notch seen with this car, by `key=value`. */
export function textsOf(file: GameSetup, files: GameSetup[], runs: DrivenRun[]): Map<string, string> {
  const seen = new Map<string, string>()
  // A setup made here has the notch itself for text, until the game saves it.
  const note = (s: { key: string; value: number; text: string }) => { if (s.text !== String(s.value)) seen.set(`${s.key}=${s.value}`, s.text) }
  files.filter((f) => f.car === file.car).forEach((f) => f.notches.forEach(note))
  const like = runLike(file, runs)
  if (like) runs.filter((r) => carName(r.vehicle) === carName(like.vehicle)).forEach((r) => r.setup.forEach(note))
  return seen
}
