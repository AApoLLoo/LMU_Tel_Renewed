// The laps left in the Paddock, as contests: one lap for each driver, the fastest first.
import type { BestLap, Ghost, GhostList } from '../protocol'

export interface Contest {
  challenge: Ghost
  /** Those that are on this PC. */
  laps: Ghost[]
  coming: Ghost[]
}

const fastest = (a: Ghost, b: Ghost) => a.lap_time_s - b.lap_time_s || a.at_ms - b.at_ms

/** The latest challenge first. */
export function contests({ ghosts, coming }: GhostList): Contest[] {
  return ghosts.filter((g) => g.of === null).sort((a, b) => b.at_ms - a.at_ms).map((challenge) => {
    const all = ghosts.filter((g) => g === challenge || g.of === challenge.id).sort(fastest)
    const here = all.filter((g) => !coming.includes(g.id))
    return { challenge, laps: here.filter((g, i) => here.findIndex((o) => o.pc === g.pc) === i), coming: all.filter((g) => coming.includes(g.id)) }
  })
}

/** My best lap here, when it beats what I sent. */
export function toPost({ challenge, laps, coming }: Contest, me: string, bests: BestLap[]): BestLap | null {
  const best = bests.find((b) => b.track === challenge.track && b.class === challenge.class)
  const sent = [...laps, ...coming].filter((g) => g.pc === me)
  return best && sent.every((g) => best.lap_time_s < g.lap_time_s) ? best : null
}
