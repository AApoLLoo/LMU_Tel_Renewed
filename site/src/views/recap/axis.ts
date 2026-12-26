/** The multiples of the smallest step of `steps` that gives at most `most` spaces between them. */
export function ticksOf(from: number, to: number, steps: number[], most: number): number[] {
  const step = steps.find((s) => (to - from) / s <= most) ?? steps[steps.length - 1]!
  const out: number[] = []
  for (let v = Math.ceil(from / step); v * step <= to; v++) out.push(v * step)
  return out
}

/** 4530 → "1:15" */
export const shortClock = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`
