// Track geometry for the map: the circuit built from positions along the lap (recorded laps and every car on track), projection to the SVG.
import type { Api, TrackAnswer } from '../../api/client'

export interface Point { x: number; z: number }
export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }

/** A position on the track with its distance along the lap, in metres. */
export interface TrackPoint extends Point { d: number }
export interface Circuit {
  points: TrackPoint[]
  /** The pit lane, in driving order; empty when unknown. */
  pit: Point[]
  /** Where sectors 2 and 3 start, in metres of the lap. */
  sectors: [number, number] | null
}
/** The circuit as it is known so far: one position per `STEP` metres of the lap, keyed by that slice. */
export type Outline = Map<number, Point>

const STEP = 10
/** Slices missing in a row before the drawing leaves a hole rather than a straight line across. */
const GAP = 3

/** The outline with the points of slices it did not have yet, or the same map when nothing is new. */
export function outlineAdd(o: Outline, points: TrackPoint[]): Outline {
  let out = o
  for (const p of points) {
    const k = Math.floor(p.d / STEP)
    if (p.d < 0 || out.has(k)) continue
    if (out === o) out = new Map(o)
    out.set(k, { x: p.x, z: p.z })
  }
  return out
}

/** The known pieces of the circuit in lap order, and whether they make the whole lap. Pieces across the line are joined. */
export function outlineRuns(o: Outline, trackLengthM: number | null): { runs: Point[][]; closed: boolean } {
  const keys = [...o.keys()].sort((a, b) => a - b)
  const runs: number[][] = []
  for (const k of keys) {
    const run = runs[runs.length - 1]
    if (run && k - run[run.length - 1]! <= GAP) run.push(k)
    else runs.push([k])
  }
  const lastKey = trackLengthM ? Math.floor(trackLengthM / STEP) : null
  const wraps = lastKey !== null && runs.length > 0 && runs[0]![0]! <= GAP && lastKey - runs[runs.length - 1]!.at(-1)! <= GAP
  const closed = wraps && runs.length === 1
  if (wraps && runs.length > 1) runs[0] = [...runs.pop()!, ...runs[0]!]
  return { runs: runs.map((r) => r.map((k) => o.get(k)!)), closed }
}

/** The three sectors of a whole lap, each one ending where the next one starts. */
export function sectorRuns(o: Outline, [s2, s3]: [number, number]): Point[][] {
  const keys = [...o.keys()].sort((a, b) => a - b)
  const from = [0, s2, s3].map((d) => keys.findIndex((k) => k >= Math.floor(d / STEP)))
  return from.map((at, i) => [...keys.slice(at, i < 2 ? from[i + 1]! + 1 : undefined), ...(i < 2 ? [] : keys.slice(0, 1))].map((k) => o.get(k)!))
}

export function bounds(points: Point[]): Bounds {
  const xs = points.map((p) => p.x)
  const zs = points.map((p) => p.z)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }
}

/** To a square SVG of `size`, same scale on both axes, centred; z up (SVG y grows down). */
export function project(p: Point, b: Bounds, size: number, padding = size * 0.05): { x: number; y: number } {
  const w = Math.max(1e-6, b.maxX - b.minX)
  const h = Math.max(1e-6, b.maxZ - b.minZ)
  const scale = (size - 2 * padding) / Math.max(w, h)
  const offX = (size - w * scale) / 2
  const offY = (size - h * scale) / 2
  return { x: offX + (p.x - b.minX) * scale, y: offY + (b.maxZ - p.z) * scale }
}

/** Where `p` is along the closed drawing of `path`, 0–1 of its length. Searched around `lap`, the car's share of the lap:
 * the two differ by a few percent, and circuits that cross themselves have two nearest points. */
export function shareAlong(path: Point[], cum: number[], p: Point, lap: number): number {
  const n = path.length
  const reach = Math.ceil(n * 0.08)
  let best = 0
  let bestD = Infinity
  for (let k = -reach; k <= reach; k++) {
    const i = (Math.round(lap * n) + k + n) % n
    const d = (path[i]!.x - p.x) ** 2 + (path[i]!.z - p.z) ** 2
    if (d < bestD) { bestD = d; best = i }
  }
  return cum[best]! / cum[n]!
}

/** Length of the closed path up to each of its points; one more entry than points, for the whole loop. */
export function lengths(path: Point[]): number[] {
  const cum = [0]
  path.forEach((a, i) => { const b = path[(i + 1) % path.length]!; cum.push(cum[i]! + Math.hypot(b.x - a.x, b.z - a.z)) })
  return cum
}

const circuitOf = ({ points, pit, sectors_m }: TrackAnswer): Circuit | null =>
  (points.length >= 3 ? { points, pit: pit.map(([x, z]) => ({ x, z })), sectors: sectors_m } : null)

/** A circuit as my own server knows it, for a garage that keeps its own; null when I never drove there. */
export async function loadNamedTrack(mine: Api, name: string | undefined): Promise<Circuit | null> {
  const [team] = await mine.myLineups()
  return team && name ? circuitOf(await mine.namedTrack(team.id, name)) : null
}

/** The circuit kept by the server for this track, else the positions of the session's last clean recorded lap
 * (or any lap with positions), or null when there is none. */
export async function loadSessionTrack(client: Api, sessionId: string): Promise<Circuit | null> {
  const kept = await client.track(sessionId).catch(() => []) // a server without the route yet: fall back to the laps
  const circuit = circuitOf(Array.isArray(kept) ? { points: kept, pit: [], sectors_m: null } : kept)
  if (circuit) return circuit
  const laps = [...(await client.sessionLaps(sessionId))].reverse().filter((l) => l.has_samples)
  const last = laps.find((l) => !l.invalidated && l.lap_time) ?? laps[0]
  if (!last) return null
  const lap = await client.lap(sessionId, last.lap)
  return lap.samples.length >= 3 ? { points: lap.samples.map((s) => ({ x: s.x, z: s.z, d: s.distance_m })), pit: [], sectors: null } : null
}
