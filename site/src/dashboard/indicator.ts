import { seconds, WAITING } from '../format'
import type { LiveState } from '../live/store'

/** Older live data than this means the bridge went quiet: the pit wall greys its figures. */
export const STALE_MS = 5000

export const isStale = (lastDataAt: number | null, now: number): boolean => lastDataAt !== null && now - lastDataAt > STALE_MS

export type Tone = 'live' | 'idle' | 'warn' | 'error'

export function indicatorText(
  s: Pick<LiveState, 'status' | 'lastDataAt' | 'activeDriver' | 'presence'>,
  now: number,
): { tone: Tone; text: string } {
  switch (s.status) {
    case 'idle':
      return { tone: 'idle', text: 'Hors ligne' }
    case 'connecting':
      return { tone: 'warn', text: 'Connexion…' }
    case 'reconnecting':
      return { tone: 'warn', text: 'Reconnexion…' }
    case 'rejected':
      return { tone: 'error', text: 'Accès refusé' }
  }
  const age = s.lastDataAt === null ? null : now - s.lastDataAt
  if (age !== null && age <= STALE_MS) {
    return { tone: 'live', text: `${s.activeDriver ?? WAITING} · données de il y a ${seconds(Math.max(0, age) / 1000)}` }
  }
  if (s.presence.length === 0) return { tone: 'idle', text: 'Connecté · aucun bridge' }
  if (age === null) return { tone: 'warn', text: 'Bridge connecté · en attente de données' }
  return { tone: 'warn', text: `Bridge silencieux depuis ${seconds(age / 1000, 0)}` }
}
