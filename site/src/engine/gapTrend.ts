// How a gap moves lap after lap, and when it closes.

export interface GapSample { lap: number; gap: number }

const WINDOW = 5
const MIN_SAMPLES = 3
/** s/lap: a slower closing rate reads as stable. */
const CLOSING = 0.05

export function gapTrend(samples: GapSample[]): { perLap: number; contactLaps: number | null } | null {
  const last5 = samples.slice(-WINDOW)
  if (last5.length < MIN_SAMPLES) return null
  const first = last5[0]!
  const last = last5[last5.length - 1]!
  if (last.lap === first.lap) return null
  const perLap = (last.gap - first.gap) / (last.lap - first.lap)
  // Rounded first: 4.2 / 0.3 is 14.000000000000002 in floating point.
  const contactLaps = perLap < -CLOSING ? Math.ceil(Number((last.gap / -perLap).toFixed(6))) : null
  return { perLap, contactLaps }
}
