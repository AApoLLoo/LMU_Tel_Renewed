// Day and night over a race, and the forecast's rain windows, as fractions of the race (0 = start, 1 = flag).
import type { ForecastNode } from '../protocol'

export type SkyKind = 'day' | 'dusk' | 'night' | 'dawn'

const DAY_S = 86400
const H = 3600
// shortcut: fixed Le Mans-like dusk/dawn hours, read sunrise/sunset per track if LMU ever exposes them
const PERIODS: { from: number; kind: SkyKind }[] = [
  { from: 0, kind: 'night' },
  { from: 5.5 * H, kind: 'dawn' },
  { from: 6.5 * H, kind: 'day' },
  { from: 21.5 * H, kind: 'dusk' },
  { from: 22.5 * H, kind: 'night' },
]

const kindAt = (tod: number): SkyKind => {
  const t = ((tod % DAY_S) + DAY_S) % DAY_S
  return [...PERIODS].reverse().find((p) => t >= p.from)!.kind
}

/** Time of day at the start, from the time of day now and the race time elapsed. */
export function raceStartTod(timeOfDayS: number, elapsedS: number, timeScale: number): number {
  return (((timeOfDayS - elapsedS * timeScale) % DAY_S) + DAY_S) % DAY_S
}

export function skyBands(p: { startTodS: number; durationS: number; timeScale: number }): { from: number; to: number; kind: SkyKind }[] {
  const span = p.durationS * p.timeScale
  if (span <= 0) return [{ from: 0, to: 1, kind: kindAt(p.startTodS) }]
  // Every period boundary crossed during the race, as track time since the start.
  const cuts: number[] = []
  const firstDay = Math.floor(p.startTodS / DAY_S) * DAY_S
  for (let day = firstDay; day < p.startTodS + span; day += DAY_S) {
    for (const per of PERIODS) {
      const at = day + per.from - p.startTodS
      if (at > 0 && at < span) cuts.push(at)
    }
  }
  const edges = [0, ...cuts.sort((a, b) => a - b), span]
  const bands: { from: number; to: number; kind: SkyKind }[] = []
  for (let i = 0; i < edges.length - 1; i++) {
    const kind = kindAt(p.startTodS + (edges[i]! + edges[i + 1]!) / 2)
    const from = edges[i]! / span
    const to = edges[i + 1]! / span
    const prev = bands[bands.length - 1]
    if (prev && prev.kind === kind) prev.to = to
    else bands.push({ from, to, kind })
  }
  return bands
}

/** Stretches of the race where the forecast gives rain at least `threshold` % likely. */
export function rainWindows(nodes: ForecastNode[], threshold = 50): { from: number; to: number }[] {
  const sorted = [...nodes].sort((a, b) => a.start_fraction - b.start_fraction)
  const out: { from: number; to: number }[] = []
  sorted.forEach((n, i) => {
    if ((n.rain_chance ?? 0) < threshold) return
    const to = sorted[i + 1]?.start_fraction ?? 1
    const prev = out[out.length - 1]
    if (prev && prev.to === n.start_fraction) prev.to = to
    else out.push({ from: n.start_fraction, to })
  })
  return out
}
