// Two laps' traces set side by side: where along the lap one loses time on the other, corner by corner, and why.
import type { LapSample } from '../protocol'

export interface Trace { samples: LapSample[]; lapTime: number | null }

export interface Channels { speed: number[]; throttle: number[]; brake: number[]; gear: number[]; steering: number[] }

export interface Aligned {
  /** Distance along the lap, every STEP_M over the stretch both laps cover. */
  d: number[]
  /** Seconds the lap is behind the reference at each point (> 0: slower). */
  delta: number[]
  /** Seconds since the lap's first point; the reference passed the same point at `time - delta`. */
  time: number[]
  ref: Channels
  lap: Channels
  /** The reference's positions, to draw the circuit. */
  refXZ: { x: number; z: number }[]
}

export interface Corner {
  n: number
  from: number
  apex: number
  to: number
  /** Seconds lost (> 0) or gained from the straight before to the straight after. */
  lossS: number
  /** Braking point against the reference, in m: < 0 brakes earlier. */
  brakeDiffM: number | null
  /** km/h at the slowest point against the reference: < 0 slower. */
  minSpeedDiff: number
  /** Full throttle again against the reference, in m: > 0 later. */
  throttleDiffM: number | null
}

const STEP_M = 5
/** A dip in speed this deep (km/h) is a corner. */
const CORNER_DROP_KMH = 20
/** Two dips closer than this belong to one corner. */
const CORNER_SPAN_M = 100
const BRAKING = 0.1
const FULL_THROTTLE = 0.9
/** Below these, a gap in braking point, speed or throttle is noise. */
const SAME_POINT_M = 5
const SAME_SPEED_KMH = 2
/** Slower than this (km/h) counts as stopped, so one slow sample cannot blow up the time. */
const MIN_SPEED_KMH = 1

/** Seconds from the first sample to each sample, from distance over speed, then fitted to the lap time when known. */
export function timeline(samples: LapSample[], lapTime: number | null): number[] {
  const t = [0]
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!
    const b = samples[i]!
    const ms = Math.max(MIN_SPEED_KMH, (a.speed_kmh + b.speed_kmh) / 2) / 3.6
    t.push(t[i - 1]! + (b.distance_m - a.distance_m) / ms)
  }
  const total = t[t.length - 1]!
  const k = lapTime && lapTime > 0 && total > 0 ? lapTime / total : 1
  return t.map((x) => x * k)
}

/** Values of a series known at `xs` (ascending), read at the ascending `at`: linear, or the last known step. */
export function readAt(xs: number[], ys: number[], at: number[], step = false): number[] {
  const out: number[] = []
  let j = 0
  for (const x of at) {
    while (j < xs.length - 2 && xs[j + 1]! < x) j++
    const x0 = xs[j]!
    const x1 = xs[j + 1] ?? x0
    if (step || x1 === x0) out.push(x >= x1 ? ys[j + 1] ?? ys[j]! : ys[j]!)
    else out.push(ys[j]! + ((ys[j + 1]! - ys[j]!) * (x - x0)) / (x1 - x0))
  }
  return out
}

function channels(s: LapSample[], at: number[]): Channels {
  const xs = s.map((p) => p.distance_m)
  const ch = (f: (p: LapSample) => number, step = false) => readAt(xs, s.map(f), at, step)
  return { speed: ch((p) => p.speed_kmh), throttle: ch((p) => p.throttle), brake: ch((p) => p.brake), gear: ch((p) => p.gear, true), steering: ch((p) => p.steering) }
}

export function compareLaps(ref: Trace, lap: Trace, stepM = STEP_M): Aligned | null {
  if (ref.samples.length < 2 || lap.samples.length < 2) return null
  const first = Math.max(ref.samples[0]!.distance_m, lap.samples[0]!.distance_m)
  const last = Math.min(ref.samples[ref.samples.length - 1]!.distance_m, lap.samples[lap.samples.length - 1]!.distance_m)
  if (last <= first) return null
  const d: number[] = []
  for (let x = Math.ceil(first / stepM) * stepM; x <= last; x += stepM) d.push(x)
  const time = (t: Trace) => readAt(t.samples.map((p) => p.distance_m), timeline(t.samples, t.lapTime), d)
  const tRef = time(ref)
  const tLap = time(lap)
  const xs = ref.samples.map((p) => p.distance_m)
  const rx = readAt(xs, ref.samples.map((p) => p.x), d)
  const rz = readAt(xs, ref.samples.map((p) => p.z), d)
  return {
    d,
    delta: tLap.map((t, i) => t - tRef[i]!),
    time: tLap,
    ref: channels(ref.samples, d),
    lap: channels(lap.samples, d),
    refXZ: rx.map((x, i) => ({ x, z: rz[i]! })),
  }
}

/** Index of the first point in [from, to] where `ys` reaches `min`, or null. */
const firstAt = (ys: number[], from: number, to: number, min: number) => {
  for (let i = from; i <= to; i++) if (ys[i]! >= min) return i
  return null
}

/** Where the braking into an apex starts: back from the apex to the last press, then to its start; null when that press began at the corner before. */
function brakeOnset(brake: number[], after: number, apex: number): number | null {
  let i = apex
  while (i > after && brake[i]! < BRAKING) i--
  if (i === after) return null
  while (i > after && brake[i - 1]! >= BRAKING) i--
  return i === after ? null : i
}

/**
 * Corners of a lap, from its speed every `stepM`: each dip of CORNER_DROP_KMH or more. They split the lap at the end of
 * the straights between them: corner k goes from bounds[k] to bounds[k + 1].
 */
export function cutCorners(v: number[], stepM: number): { apexes: number[]; bounds: number[] } {
  const span = Math.round(CORNER_SPAN_M / stepM)
  const apexes: number[] = []
  let peak = v[0]!
  for (let i = 1; i < v.length - 1; i++) {
    peak = Math.max(peak, v[i]!)
    const lowest = v.slice(Math.max(0, i - span), i + span + 1).every((x) => x >= v[i]!)
    if (v[i]! < v[i - 1]! && lowest && peak - v[i]! >= CORNER_DROP_KMH) {
      apexes.push(i)
      peak = v[i]!
    }
  }
  // Between two corners: the last point at the top speed of the straight joining them.
  const bounds = [0]
  for (let k = 0; k + 1 < apexes.length; k++) {
    let best = apexes[k]!
    for (let i = apexes[k]!; i <= apexes[k + 1]!; i++) if (v[i]! >= v[best]!) best = i
    bounds.push(best)
  }
  bounds.push(v.length - 1)
  return { apexes, bounds }
}

/** What each corner of the reference costs: they cut the whole lap, so their losses add up to the whole gap. */
export function cornerLosses(a: Aligned): Corner[] {
  const { apexes, bounds } = cutCorners(a.ref.speed, a.d[1]! - a.d[0]!)
  return apexes.map((apex, k) => {
    const from = bounds[k]!
    const to = bounds[k + 1]!
    const zone = (ys: number[]) => Math.min(...ys.slice(from, to + 1))
    // The lap may brake before the reference leaves top speed, so search back from the apex to the corner before.
    const prev = k > 0 ? apexes[k - 1]! : -1
    const brakeRef = brakeOnset(a.ref.brake, prev, apex)
    const brakeLap = brakeOnset(a.lap.brake, prev, apex)
    const gasRef = firstAt(a.ref.throttle, apex, to, FULL_THROTTLE)
    const gasLap = firstAt(a.lap.throttle, apex, to, FULL_THROTTLE)
    return {
      n: k + 1, from: a.d[from]!, apex: a.d[apex]!, to: a.d[to]!,
      lossS: a.delta[to]! - a.delta[from]!,
      brakeDiffM: brakeRef !== null && brakeLap !== null ? a.d[brakeLap]! - a.d[brakeRef]! : null,
      minSpeedDiff: zone(a.lap.speed) - zone(a.ref.speed),
      throttleDiffM: gasRef !== null && gasLap !== null ? a.d[gasLap]! - a.d[gasRef]! : null,
    }
  })
}

/** Where the lap is `seconds` after the point `from` (a fractional index of `d`). */
export function advance(time: number[], from: number, seconds: number): number {
  const last = time.length - 1
  let i = Math.min(last, Math.floor(from))
  if (i >= last) return last
  const target = time[i]! + (time[i + 1]! - time[i]!) * (from - i) + seconds
  while (i < last && time[i + 1]! <= target) i++
  if (i >= last) return last
  const span = time[i + 1]! - time[i]!
  return span > 0 ? i + (target - time[i]!) / span : i
}

/** What differs in a corner, in words; empty when the two laps drive it alike. */
export function reasonOf(c: Corner): string {
  const parts: string[] = []
  const m = (x: number) => Math.round(Math.abs(x))
  if (c.brakeDiffM !== null && Math.abs(c.brakeDiffM) >= SAME_POINT_M) parts.push(`freine ${m(c.brakeDiffM)} m plus ${c.brakeDiffM < 0 ? 'tôt' : 'tard'}`)
  if (Math.abs(c.minSpeedDiff) >= SAME_SPEED_KMH) parts.push(`${m(c.minSpeedDiff)} km/h de ${c.minSpeedDiff < 0 ? 'moins' : 'plus'} au point de corde`)
  if (c.throttleDiffM !== null && Math.abs(c.throttleDiffM) >= SAME_POINT_M) parts.push(`remet les gaz ${m(c.throttleDiffM)} m plus ${c.throttleDiffM > 0 ? 'tard' : 'tôt'}`)
  return parts.join(' · ')
}
