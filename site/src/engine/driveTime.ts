// Drive time per driver against the race's minimum and maximum.
import type { LapRecord } from '../protocol'
import type { Driver } from './types'

export type DriveStatus = 'OK' | 'NEAR_MAX' | 'OVER_MAX' | 'NEEDS_TIME'

export interface DriveTimeRow {
  user: string
  color: string
  driven: number
  isActive: boolean
  status: DriveStatus
  /** Seconds still needed to reach the minimum (0 if met or minimum off). */
  toMin: number
  /** Seconds left before the maximum (null if maximum off). */
  toMax: number | null
}

/** Warn the driver in the car this many seconds before the limit. */
export const NEAR_MAX_MARGIN = 600

export interface DriveTimeInput {
  drivers: Driver[]
  activeDriver: string | null
  raceTimeRemaining: number
  minSeconds: number // 0 = off
  maxSeconds: number // 0 = off
}

/** Seconds driven per account: the sum of the lap times of their laps. */
export function drivenSeconds(laps: LapRecord[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const l of laps) if (l.lap_time !== null && l.lap_time > 0) out[l.driver] = (out[l.driver] ?? 0) + l.lap_time
  return out
}

const getStatus = (driven: number, isActive: boolean, min: number, max: number): DriveStatus => {
  if (max > 0 && driven >= max) return 'OVER_MAX'
  if (max > 0 && isActive && driven >= max - NEAR_MAX_MARGIN) return 'NEAR_MAX'
  if (min > 0 && driven < min) return 'NEEDS_TIME'
  return 'OK'
}

export function calculateDriveTime(p: DriveTimeInput): { rows: DriveTimeRow[]; minAtRisk: boolean } {
  const { minSeconds: min, maxSeconds: max } = p

  const rows = p.drivers.map((d): DriveTimeRow => {
    const driven = d.drivenS
    const isActive = d.user === p.activeDriver
    return {
      user: d.user,
      color: d.color,
      driven,
      isActive,
      status: getStatus(driven, isActive, min, max),
      toMin: min > 0 ? Math.max(0, min - driven) : 0,
      toMax: max > 0 ? Math.max(0, max - driven) : null,
    }
  })

  // One car: the remaining minimums are driven one after another.
  const totalNeeded = rows.reduce((sum, r) => sum + r.toMin, 0)
  return { rows, minAtRisk: min > 0 && totalNeeded > p.raceTimeRemaining }
}
