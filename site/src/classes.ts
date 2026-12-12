// Car classes: a short label beside the colour, so the class reads without colour vision.
export type ClassKey = 'hypercar' | 'lmp2' | 'lmp3' | 'gt3' | 'other'

export function classKey(raw: string): ClassKey {
  const c = raw.toLowerCase()
  if (/hyper|lmh|lmdh/.test(c)) return 'hypercar'
  if (c.includes('lmp3')) return 'lmp3'
  if (c.includes('lmp2')) return 'lmp2'
  if (c.includes('gt3')) return 'gt3'
  return 'other'
}

export const CLASS_LABEL: Record<ClassKey, string> = { hypercar: 'HY', lmp2: 'P2', lmp3: 'P3', gt3: 'GT3', other: '?' }
export const CLASS_COLOR: Record<ClassKey, string> = { hypercar: '#ef4444', lmp2: '#3b82f6', lmp3: '#a855f7', gt3: '#f97316', other: '#94a3b8' }
