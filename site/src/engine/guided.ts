// A test step by step: laps for reference, one setting changed, the same laps again, then which was faster. All of it is read from the runs.
import type { SetupValue } from '../protocol'
import { compareRuns, MIN_CLEAN, type RunComparison, type RunStats } from './runs'
import { setupDiff, twin, WHEEL_KEY } from './setup'

/** Laps that start runs. */
export interface Guide {
  /** The reference is the first run from this one with enough clean laps. */
  from: number
  /** Runs up to this one are judged already. */
  after: number
}
export interface Change { label: string; a: string; b: string }
export type Step =
  | { at: 'reference'; laps: number }
  /** A setup was never read: enter the garage and go out again. */
  | { at: 'blind' }
  /** `changes`: how the car differs from the reference by now. */
  | { at: 'change'; reference: RunStats; changes: Change[] }
  | { at: 'try'; reference: RunStats; change: Change; laps: number }
  | { at: 'verdict'; reference: RunStats; tried: RunStats; change: Change; result: RunComparison }

/** The left and the right of an axle changed alike count as one. */
export function changesOf(a: SetupValue[], b: SetupValue[]): Change[] {
  const diff = setupDiff(a, b)
  return diff.flatMap((d) => {
    const other = diff.find((x) => x.key === twin(d.key))
    if (!other || other.a !== d.a || other.b !== d.b) return [{ label: d.label, a: d.a, b: d.b }]
    return WHEEL_KEY.exec(d.key)![2]!.endsWith('L') ? [{ label: d.label.replace(/ gauche$/, ''), a: d.a, b: d.b }] : []
  })
}

/** `live`: the car as it is in the garage now. */
export function guide(runs: RunStats[], g: Guide, live: SetupValue[]): Step {
  const reference = runs.find((r) => r.firstLap >= g.from && r.clean >= MIN_CLEAN)
  if (!reference) return { at: 'reference', laps: runs.filter((r) => r.firstLap >= g.from).pop()?.clean ?? 0 }
  const tried = runs.filter((r) => r.firstLap > Math.max(reference.firstLap, g.after)).pop()
  const before = reference.run?.setup ?? []
  const after = tried?.run?.setup ?? []
  if (!before.length || (tried && !after.length)) return { at: 'blind' }
  const [change, more] = changesOf(before, after)
  if (!tried || !change || more) return { at: 'change', reference, changes: changesOf(before, live.length ? live : after) }
  if (tried.clean < MIN_CLEAN) return { at: 'try', reference, change, laps: tried.clean }
  return { at: 'verdict', reference, tried, change, result: compareRuns(reference, tried) }
}
