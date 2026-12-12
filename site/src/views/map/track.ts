// Track geometry for the map: outline from a recorded lap, live trace, projection to the SVG.
import type { Api } from '../../api/client'

export interface Point { x: number; z: number }
export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }

const far = (a: Point, b: Point, step: number) => Math.hypot(a.x - b.x, a.z - b.z) >= step

/** A lap's positions thinned to one point every `stepM`, closed (last point = first). */
export function trackFromSamples(samples: Point[], stepM = 10): Point[] {
  const out: Point[] = []
  for (const s of samples) {
    const p = { x: s.x, z: s.z }
    if (!out.length || far(out[out.length - 1]!, p, stepM)) out.push(p)
  }
  if (out.length) out.push(out[0]!)
  return out
}

/** The live trace with `point` added, or the same array when it is closer than `minStepM` to the last one. */
export function traceAppend(track: Point[], point: Point, minStepM = 5): Point[] {
  const last = track[track.length - 1]
  return last && !far(last, point, minStepM) ? track : [...track, point]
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

/** The outline of the session's last recorded lap with positions, or null when there is none. */
export async function loadSessionTrack(client: Api, sessionId: string): Promise<Point[] | null> {
  const laps = await client.sessionLaps(sessionId)
  const last = [...laps].reverse().find((l) => l.has_samples)
  if (!last) return null
  const lap = await client.lap(sessionId, last.lap)
  const track = trackFromSamples(lap.samples)
  return track.length >= 3 ? track : null
}
