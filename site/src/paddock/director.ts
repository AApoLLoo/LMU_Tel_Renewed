// The automatic director: which garage each screen of the wall shows, and why. It reads the garages' cards only,
// once a second, so it follows the whole Paddock without opening anything more.
import { carClass } from '../classes'
import { lapTime, seconds } from '../format'
import type { Garage, GarageLive } from '../protocol'
import { MY_RACE, type Slot } from './slots'

/** The smaller, the more it matters. */
const PRIORITY = { finish: 1, battle: 2, stop: 3, driver: 4, place: 5, best: 6, yellow: 7 } as const
export type EventKind = keyof typeof PRIORITY
/** Between two garages of the Paddock. */
const OUR_BATTLE = 1

const NEWS_MS = 20_000
/** A battle: closer than this, for this long. */
const CLOSE_S = 1
const CLOSE_MS = 3000
/** A stop is told until the car is back in the race, or stays in its garage. */
const AFTER_STOP_MS = 10_000
const LONGEST_STOP_MS = 120_000
/** A screen keeps its garage at least this long; the finish does not wait. */
const HELD_MS = 12_000
const TURN_MS = 30_000
/** Cards stop for a moment when the driver changes. */
const HOLE_MS = 10_000
const FORGOTTEN_MS = 120_000

export interface Happening { kind: EventKind; text: string; priority: number; since: number }
export interface Shown extends Slot { since: number }

interface Seen {
  live: GarageLive
  at: number
  /** No card since. */
  hole: boolean
  closeSince: number | null
  outAt: number | null
  news: (Happening & { until: number })[]
}

export interface Direction {
  shown: Shown[]
  /** What happens in each garage, the most important first told. */
  events: Record<string, Happening>
  /** Garages that drive are waiting for a screen. */
  turning: boolean
  seen: Record<string, Seen>
  /** When each garage left the screens, and when a screen last changed. */
  left: Record<string, number>
  changedAt: number
}

const place = (l: GarageLive) => (l.class_position === null ? '' : `P${l.class_position} ${carClass(l.class).label}`)

function follow(prev: Seen | undefined, live: GarageLive, now: number, ours: (driver: string, track: string) => boolean): Seen {
  const p = prev?.live
  const same = p && p.track === live.track && p.kind === live.kind ? prev : undefined
  const race = live.kind === 'race' && !live.finished
  const outAt = same && !same.hole && p!.in_pits && !live.in_pits ? now : (same?.outAt ?? null)
  let news = (same?.news ?? []).filter((n) => n.kind !== 'battle' && now < n.until)
  const tell = (kind: EventKind, text: string, ms = NEWS_MS) => {
    news = [...news.filter((n) => n.kind !== kind), { kind, text, priority: PRIORITY[kind], since: now, until: now + ms }]
  }

  if (same && p) {
    if (p.driver && live.driver && p.driver !== live.driver) tell('driver', `${live.driver} prend le volant`)
    // After a hole, what changed meanwhile may not have changed just now.
    if (!same.hole) {
      if (live.finished && !p.finished) tell('finish', ['Arrivée', place(live)].filter(Boolean).join(' : '))
      if (race && live.in_pits && !p.in_pits) tell('stop', 'Arrêt aux stands', LONGEST_STOP_MS)
      if (outAt === now) news = news.map((n) => (n.kind === 'stop' ? { ...n, until: Math.min(n.until, now + AFTER_STOP_MS) } : n))
      const onTheRoad = !live.in_pits && !p.in_pits && (outAt === null || now - outAt >= AFTER_STOP_MS)
      if (race && onTheRoad && live.class_position !== null && p.class_position !== null && live.class_position !== p.class_position) {
        tell('place', `Place ${live.class_position < p.class_position ? 'gagnée' : 'perdue'} : ${place(live)}`)
      }
      if (live.best_lap_s !== null && p.best_lap_s !== null && live.best_lap_s < p.best_lap_s) tell('best', `Record personnel : ${lapTime(live.best_lap_s)}`)
      if (live.yellow && !p.yellow) tell('yellow', 'Drapeau jaune')
    }
  }

  const rival = [live.ahead, live.behind].filter((n) => n !== null && n.gap_s < CLOSE_S).sort((a, b) => a!.gap_s - b!.gap_s)[0]
  const closeSince = race && !live.in_pits && rival ? ((same && !same.hole ? same.closeSince : null) ?? now) : null
  if (rival && closeSince !== null && now - closeSince >= CLOSE_MS) {
    const priority = ours(rival.driver, live.track) ? OUR_BATTLE : PRIORITY.battle
    news = [...news, { kind: 'battle', text: `Bagarre avec ${rival.driver} à ${seconds(rival.gap_s)}`, priority, since: closeSince + CLOSE_MS, until: Infinity }]
  }
  return { live, at: now, hole: false, closeSince, outAt, news }
}

/** `slots`: the screens as they are, with what was pinned by hand. */
export function direct(before: Direction | null, garages: Garage[], slots: Slot[], auto: boolean, now: number): Direction {
  const ours = (driver: string, track: string) => garages.some((g) => g.live?.driver === driver && g.live.track === track)
  const seen: Record<string, Seen> = {}
  const events: Record<string, Happening> = {}
  for (const g of garages) {
    const prev = before?.seen[g.id]
    if (g.here && !g.visit) continue // closed: what it showed is forgotten
    const known = prev && now - prev.at <= FORGOTTEN_MS ? prev : undefined
    if (g.live) seen[g.id] = follow(known, g.live, now, ours)
    else if (known) seen[g.id] = { ...known, hole: true, closeSince: null, news: known.news.filter((n) => n.kind !== 'battle' && now < n.until) }
    const [first] = [...(seen[g.id]?.news ?? [])].sort((a, b) => a.priority - b.priority || b.since - a.since)
    if (first) events[g.id] = { kind: first.kind, text: first.text, priority: first.priority, since: first.since }
  }

  const shown: Shown[] = slots.map((s, i) => {
    const was = before?.shown[i]
    return { ...s, since: was && was.garage === s.garage ? was.since : now }
  })
  const left = { ...before?.left }
  let changedAt = before?.changedAt ?? now
  const driving = garages.filter((g) => g.visit && g.live).map((g) => g.id)
  const waiting = () => driving.filter((id) => !shown.some((s) => s.garage === id))
  if (!auto) return { shown, events, turning: false, seen, left, changedAt }

  const put = (i: number, id: string) => {
    const old = shown[i]!.garage
    if (old) left[old] = now
    shown[i] = { garage: id, pinned: false, since: now }
    changedAt = now
  }
  const free = shown.map((_, i) => i).filter((i) => !shown[i]!.pinned && shown[i]!.garage !== MY_RACE)
  const news = (id: string | null) => (id ? events[id]?.priority : undefined) ?? Infinity
  /** The best news first, then who has waited the longest. */
  const next = () => waiting().sort((a, b) => (news(a) === news(b) ? (left[a] ?? 0) - (left[b] ?? 0) : news(a) - news(b)))[0]
  const stays = (id: string | null) => id !== null && (driving.includes(id) || (seen[id] !== undefined && now - seen[id].at < HOLE_MS))

  for (const i of free) {
    const id = stays(shown[i]!.garage) ? undefined : next()
    if (id) put(i, id)
  }
  const id = next()
  if (id) {
    // The quietest screen first, then the one that has been there the longest.
    const [quietest] = free.sort((a, b) => (news(shown[a]!.garage) === news(shown[b]!.garage) ? shown[a]!.since - shown[b]!.since : news(shown[b]!.garage) - news(shown[a]!.garage)))
    if (quietest !== undefined) {
      const { garage, since } = shown[quietest]!
      const better = news(id) < news(garage) && (news(id) === 1 || now - since >= HELD_MS)
      const itsTurn = news(garage) === Infinity && now - changedAt >= TURN_MS
      if (better || itsTurn) put(quietest, id)
    }
  }
  return { shown, events, turning: waiting().length > 0, seen, left, changedAt }
}
