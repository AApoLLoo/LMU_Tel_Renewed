// Car classes, as the race has them: each class name the game sends is a category. A short label beside
// the colour, so the class reads without colour vision.
export interface CarClass { id: string; label: string; color: string }

// The usual classes keep their short label and colour; the name is compared without case or punctuation.
const KNOWN: [RegExp, string, string][] = [
  [/^(hypercar|hyper|lmh|lmdh)$/, 'HY', '#d9434b'],
  [/^lmp2$/, 'P2', '#3d7fe0'],
  [/^lmp3$/, 'P3', '#a855f7'],
  [/^(lm)?gt3$/, 'GT3', '#2fa66a'],
  [/^(lm)?gte$/, 'GTE', '#f59e0b'],
]
// Any other class gets one of these, always the same for the same name.
const OTHER_COLORS = ['#ec4899', '#14b8a6', '#eab308', '#f97316', '#6366f1', '#84cc16']

export function carClass(raw: string): CarClass {
  const id = raw.trim() || '?'
  const known = KNOWN.find(([re]) => re.test(id.toLowerCase().replace(/[^a-z0-9]/g, '')))
  if (known) return { id, label: known[1], color: known[2] }
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return { id, label: id, color: OTHER_COLORS[h % OTHER_COLORS.length]! }
}

/** The classes in this race, fastest first: by the position of each class's best placed car. */
export function raceClasses(vehicles: { class: string; position: number | null }[]): CarClass[] {
  const best = new Map<string, number>()
  for (const v of vehicles) {
    const id = carClass(v.class).id
    best.set(id, Math.min(best.get(id) ?? Infinity, v.position ?? Infinity))
  }
  return [...best].sort((a, b) => a[1] - b[1]).map(([id]) => carClass(id))
}
