import { countdown } from '../format'
import type { Meeting } from '../protocol'

const HOUR_MS = 3_600_000

export const isOver = (m: Meeting, now: number) => m.start_ms + (m.hours ?? 0) * HOUR_MS <= now

/** Where a planned race is by now. */
export function raceState(m: Meeting, now: number): string {
  if (now < m.start_ms) return countdown(m.start_ms - now)
  if (m.hours === null) return 'Commencée'
  return isOver(m, now) ? 'Terminée' : 'En cours'
}

/** The next race, or the one that runs now. */
export const nextRace = (all: Meeting[], now: number): Meeting | undefined => all.find((m) => !isOver(m, now))
