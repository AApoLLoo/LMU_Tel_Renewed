/** Seconds until the car crosses the line at its current speed; null when stopped, slow or unknown. */
export function timeToLine(lapDistanceM: number | null, trackLengthM: number | null, speedKmh: number | null): number | null {
  if (lapDistanceM === null || trackLengthM === null || speedKmh === null || speedKmh < 10) return null
  return Math.max(0, trackLengthM - lapDistanceM) / (speedKmh / 3.6)
}
