// When a driver cannot drive. Kept in universal time: each one reads and writes it on their own clock.

/** Minutes of the day, UTC, [from, to): repeated every day, past midnight when `to` comes first. */
export type Away = [number, number]

const DAY_MIN = 1440
const MIN_MS = 60_000
const DAY_MS = DAY_MIN * MIN_MS

/** True when an absence covers any moment of [fromMs, toMs). */
export function isAway(ranges: Away[] | undefined, fromMs: number, toMs: number): boolean {
  return (ranges ?? []).some(([from, to]) => {
    const start = from * MIN_MS
    const length = ((to - from + DAY_MIN) % DAY_MIN || DAY_MIN) * MIN_MS
    // The first one that ends after `fromMs`.
    const day = Math.floor((fromMs - start - length) / DAY_MS) + 1
    return start + day * DAY_MS < toMs
  })
}

/** From "HH:MM" here. */
export function toUtcMinute(text: string): number | null {
  const [h, m] = text.split(':').map(Number)
  if (h === undefined || m === undefined || !Number.isInteger(h) || !Number.isInteger(m)) return null
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}

/** "HH:MM" here. */
export function fromUtcMinute(minute: number): string {
  const d = new Date()
  d.setUTCHours(0, minute, 0, 0)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
