// Plan shortcuts on the selected stint: ↑ ↓ laps; Ctrl+Z undoes this screen's last change.
import { useEffect, useEffectEvent } from 'react'

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)

/** `nudge` is null while no stint that can change is selected. */
export function useStintShortcuts({ nudge, undo }: { nudge: ((delta: 1 | -1) => void) | null; undo: () => void }) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (typing(e.target)) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      undo()
      return
    }
    const delta = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : null
    if (!nudge || delta === null) return
    e.preventDefault()
    nudge(delta)
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
}

export { typing }
