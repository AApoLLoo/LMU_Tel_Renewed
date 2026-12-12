// Track-limit points of the car against the session's penalty threshold.
// LMU counts in steps: points = steps / steps per point; a penalty falls at steps per penalty.

export type TrackLimitLevel = 'none' | 'warn' | 'urgent' | 'penalty'

export function trackLimits(
  steps: number | null | undefined,
  perPoint: number | null | undefined,
  perPenalty: number | null | undefined,
): { points: number; threshold: number; level: TrackLimitLevel } | null {
  if (steps == null || !perPoint || !perPenalty) return null
  const points = Math.floor(steps / perPoint)
  const threshold = Math.ceil(perPenalty / perPoint)
  const level: TrackLimitLevel = points >= threshold ? 'penalty'
    : points > 0 && points >= threshold - 1 ? 'urgent'
      : points > 0 && points >= threshold / 2 ? 'warn' : 'none'
  return { points, threshold, level }
}
