import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** The person asked their system for less motion. */
export const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** The value before its last change, for `ms` after it changed; null the rest of the time. */
export function useLastChange(value: number | null, ms = 5000): number | null {
  const [s, setS] = useState({ value, was: null as number | null })
  if (s.value !== value) setS({ value, was: s.value })
  useEffect(() => {
    if (s.was === null) return
    const t = setTimeout(() => setS((c) => ({ ...c, was: null })), ms)
    return () => clearTimeout(t)
  }, [s.value, s.was, ms])
  return s.was
}

/** Put the ref on a list's parent: children that change place slide there, so an overtake is seen, not just read. */
export function useSlidingRows<T extends HTMLElement>() {
  const list = useRef<T>(null)
  const tops = useRef(new Map<Element, number>())
  useLayoutEffect(() => {
    const now = new Map<Element, number>()
    for (const row of (list.current?.children ?? []) as Iterable<HTMLElement>) {
      const top = row.offsetTop
      const was = tops.current.get(row)
      now.set(row, top)
      if (was !== undefined && was !== top && !still()) {
        row.animate([{ translate: `0 ${was - top}px` }, { translate: '0 0' }], { duration: 500, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
      }
    }
    tops.current = now
  })
  return list
}
