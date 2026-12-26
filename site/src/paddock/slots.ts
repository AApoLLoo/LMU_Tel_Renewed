// What the wall shows, kept on this PC.

/** The garage of this PC, among the others. */
export const MY_RACE = 'moi'
export const SCREENS = [1, 2, 4] as const
const MOST = 4

export interface Slot {
  /** An id, or `MY_RACE`. */
  garage: string | null
  /** The director leaves it alone. */
  pinned: boolean
}
export interface WallChoice {
  screens: (typeof SCREENS)[number]
  /** The director fills the screens that are not pinned. */
  auto: boolean
  slots: Slot[]
}

const KEY = 'nmfs.mur'
const EMPTY: Slot = { garage: null, pinned: false }

export function loadWall(): WallChoice {
  let raw: Partial<Record<keyof WallChoice, unknown>> = {}
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as typeof raw
  } catch { /* unreadable: as the first time */ }
  const slots = Array.isArray(raw.slots) ? (raw.slots as (Partial<Slot> | null)[]) : []
  return {
    screens: SCREENS.find((n) => n === raw.screens) ?? 4,
    auto: raw.auto !== false,
    slots: Array.from({ length: MOST }, (_, i) => {
      const s = slots[i]
      return typeof s?.garage === 'string' ? { garage: s.garage, pinned: s.pinned === true } : EMPTY
    }),
  }
}

export const saveWall = (w: WallChoice) => localStorage.setItem(KEY, JSON.stringify(w))

/** What the director now shows on the first screens. A garage that waited on a hidden one is not shown twice. */
export function withShown(w: WallChoice, shown: Slot[]): WallChoice {
  if (shown.every((s, i) => s.garage === w.slots[i]!.garage && s.pinned === w.slots[i]!.pinned)) return w
  const slots = w.slots.map((s, i) => (i < shown.length ? { garage: shown[i]!.garage, pinned: shown[i]!.pinned } : shown.some((x) => x.garage === s.garage) ? EMPTY : s))
  return { ...w, slots }
}

/** Two screens on one garage would take two of its places: they swap. */
export function place(slots: Slot[], at: number, garage: string | null, pinned: boolean): Slot[] {
  const from = garage === null ? -1 : slots.findIndex((s) => s.garage === garage)
  return slots.map((s, i) => (i === at ? { garage, pinned } : i === from ? { ...slots[at]!, pinned: false } : s))
}
