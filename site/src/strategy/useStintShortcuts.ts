// Plan shortcuts on the selected stint: ↑ ↓ laps, 8 0 2 fuel/energy ratio; Ctrl+Z undoes this screen's last change.
import { useEffect, useEffectEvent } from 'react'
import type { Stint } from '../engine/strategyEngine'
import { setStint, type RacePlan } from './plan'

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)

export function useStintShortcuts(p: {
  stints: Stint[] | undefined
  selected: number | null
  edit: (fn: (p: RacePlan) => RacePlan) => void
  undo: () => void
}) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (typing(e.target)) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      p.undo()
      return
    }
    const s = p.stints?.find((x) => x.id === p.selected)
    if (!s || s.isDone) return
    const patch =
      e.key === 'ArrowUp' ? { laps: Math.min(100, (s.lapsCount || 1) + 1) }
        : e.key === 'ArrowDown' ? { laps: Math.max(1, (s.lapsCount || 1) - 1) }
          : e.key === '8' ? { fuel_energy_ratio: 0.8 }
            : e.key === '0' ? { fuel_energy_ratio: 1.0 }
              : e.key === '2' ? { fuel_energy_ratio: 1.2 }
                : null
    if (!patch) return
    e.preventDefault()
    p.edit((plan) => setStint(plan, s.id, patch))
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
}

export { typing }
