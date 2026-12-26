import type { TraceSession } from './dashboard/context'

// One formatter per kind of value, so a number always reads the same way with its unit.
// A missing value is shown as WAITING, never as 0 or NaN.

export const WAITING = '—'

type N = number | null | undefined

const ok = (v: N): v is number => typeof v === 'number' && Number.isFinite(v)
const pad = (n: number) => String(n).padStart(2, '0')

/** 100.323 → "1:40.323" */
export function lapTime(s: N): string {
  if (!ok(s)) return WAITING
  const ms = Math.round(Math.max(0, s) * 1000)
  const min = Math.floor(ms / 60000)
  const rest = (ms % 60000) / 1000
  return `${min}:${rest.toFixed(3).padStart(6, '0')}`
}

/** Sector time: 30.5 → "30.500"; a minute or more reads like a lap time. */
export const sectorTime = (s: N): string => (ok(s) && s < 60 ? s.toFixed(3) : lapTime(s))

/** 2.4 → "+2.4" */
export function gap(s: N): string {
  if (!ok(s)) return WAITING
  return `${s < 0 ? '-' : '+'}${Math.abs(s).toFixed(1)}`
}

/** Gap to a car: laps when a lap or more, seconds otherwise. */
export const gapText = (seconds: N, lapsBehind: N): string =>
  ok(lapsBehind) && lapsBehind > 0 ? `+${lapsBehind} T` : ok(seconds) && seconds > 0 ? gap(seconds) : WAITING

/** 18190 → "5 h 03", 725 → "12 min 05", 42 → "42 s" */
export function duration(s: N): string {
  if (!ok(s)) return WAITING
  const t = Math.max(0, Math.floor(s))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  if (h > 0) return `${h} h ${pad(m)}`
  if (m > 0) return `${m} min ${pad(t % 60)}`
  return `${t} s`
}

/** 18192 → "05:03:12" */
export function clock(s: N): string {
  if (!ok(s)) return WAITING
  const t = Math.max(0, Math.floor(s))
  return `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`
}

/** Track time of day as hh:mm; the game counts past midnight. */
export const trackTime = (s: N): string => (ok(s) ? clock(s % 86400).slice(0, 5) : WAITING)

const unit = (v: N, digits: number, u: string) => (ok(v) ? `${v.toFixed(digits)} ${u}` : WAITING)

export const liters = (l: N, digits = 1) => unit(l, digits, 'L')
/** Input already in %. */
export const percent = (p: N, digits = 0) => unit(p, digits, '%')
/** Input as a 0–1 fraction, shown in %. */
export const fraction = (f: N, digits = 0) => (ok(f) ? percent(f * 100, digits) : WAITING)
export const celsius = (c: N) => unit(c, 0, '°C')
export const kpa = (p: N) => unit(p, 0, 'kPa')
export const seconds = (s: N, digits = 1) => unit(s, digits, 's')
export const kmh = (v: N) => unit(v, 0, 'km/h')
/** 21504000 → "21.5 Mo" */
export const bytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)} Mo` : `${Math.round(n / 1e3)} Ko`)
/** "05/12/2026" */
export const dateText = (ms: number) => new Date(ms).toLocaleDateString('fr-FR')

/** "hier à 21:40" */
export function momentText(ms: number, now: number): string {
  const at = new Date(ms)
  const midnight = (days: number) => {
    const d = new Date(now)
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days).getTime()
  }
  const day = ms >= midnight(0) ? "aujourd'hui" : ms >= midnight(1) ? 'hier' : `le ${at.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}`
  return `${day} à ${at.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
}

/** "dans 8 jours", "dans 2 h 10" */
export const countdown = (ms: number): string => (ms >= 2 * 86_400_000 ? `dans ${Math.floor(ms / 86_400_000)} jours` : `dans ${duration(ms / 1000)}`)

/** "samedi 3 janvier à 21:00" */
export const dayText = (ms: number): string => {
  const at = new Date(ms)
  return `${at.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} à ${at.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
}

/** How sure a guess is. */
export const CONFIDENCE = { high: 'haute', medium: 'moyenne', low: 'basse' } as const

export const SESSION_KIND: Record<string, string> = { race: 'Course', practice: 'Essais', qualify: 'Qualifications', warmup: 'Warm-up' }
/** A session in a list to choose from. */
export const sessionName = (s: TraceSession, live: string | null) =>
  s.id === live ? 'Séance en cours' : `${s.mine ? 'Moi · ' : ''}${SESSION_KIND[s.kind] ?? s.kind} · ${s.track} · ${dateText(s.started_at_ms)}`
