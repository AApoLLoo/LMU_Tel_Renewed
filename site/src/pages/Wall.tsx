// The wall: several garages of the Paddock at once, each on its screen.
import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import type { WebSocketLike } from '../live/connection'
import { direct, type Direction } from '../paddock/director'
import { Screen } from '../paddock/Screen'
import { loadWall, MY_RACE, place, saveWall, SCREENS, withShown, type WallChoice } from '../paddock/slots'
import { usePaddock } from '../paddock/usePaddock'
import type { PaddockInfo } from '../protocol'
import { isSolo } from '../solo'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Loading } from '../ui/Loading'

const GRID: Record<WallChoice['screens'], string> = { 1: '', 2: 'lg:grid-cols-2', 4: 'md:grid-cols-2 md:grid-rows-2' }

export function PaddockWall({ makeSocket }: { makeSocket?: (url: string) => WebSocketLike }) {
  const { state, at, error } = usePaddock()
  const [wall, change] = useState(loadWall)
  const [read, setRead] = useState<{ info: PaddockInfo; wall: WallChoice; direction: Direction } | null>(null)
  const info = state?.paddock
  // Directed anew with each answer of the app, and with each choice made here.
  if (info && (read?.info !== info || read.wall !== wall)) {
    const direction = direct(read?.direction ?? null, info.garages, wall.slots.slice(0, wall.screens), wall.auto, at)
    const next = withShown(wall, direction.shown)
    change(next)
    setRead({ info, wall: next, direction })
  }
  useEffect(() => saveWall(wall), [wall])
  if (!isSolo()) return <Navigate to="/" replace />
  if (state && !info) return <Navigate to="/paddock" replace />
  return (
    <div className="flex min-h-screen flex-col gap-4 p-4">
      <header className="flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2">
        <Link to="/paddock" aria-label="Paddock" className="rounded-lg py-2 text-sm font-bold text-fg-2 hover:text-fg-1">‹ Paddock</Link>
        <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold italic">Mur d'écrans</h1>
        <div role="group" aria-label="Nombre d'écrans" className="flex gap-1 rounded-[9px] bg-ink-card p-1">
          {SCREENS.map((n) => (
            <button key={n} type="button" aria-label={`${n} écran${n > 1 ? 's' : ''}`} aria-pressed={wall.screens === n} onClick={() => change({ ...wall, screens: n })}
              className={`min-h-9 min-w-10 rounded-[7px] px-3 text-sm font-medium transition-colors duration-150 ${wall.screens === n ? 'bg-fg-1 text-ink-bg' : 'text-fg-2 hover:bg-ink-raised hover:text-fg-1'}`}>
              {n}
            </button>
          ))}
        </div>
        <Button variant={wall.auto ? 'primary' : 'secondary'} aria-pressed={wall.auto} title="Montre toute seule les garages où il se passe quelque chose" onClick={() => change({ ...wall, auto: !wall.auto })}>Régie auto</Button>
      </header>
      {error && <Card variant="alert"><span role="alert">{error}</span></Card>}
      {info ? (
        <main className={`grid flex-1 auto-rows-fr gap-4 ${GRID[wall.screens]}`}>
          {wall.slots.slice(0, wall.screens).map((slot, i) => (
            <Screen key={i} n={i + 1} garage={slot.garage} garages={info.garages} mine={info.mine} makeSocket={makeSocket}
              event={slot.garage ? read?.direction.events[slot.garage] : undefined} turning={read?.direction.turning === true && !slot.pinned && slot.garage !== MY_RACE}
              pinned={wall.auto ? slot.pinned : null} pin={() => change({ ...wall, slots: wall.slots.map((s, n) => (n === i ? { ...s, pinned: !s.pinned } : s)) })}
              choose={(garage) => change({ ...wall, slots: place(wall.slots, i, garage, wall.auto && garage !== null) })} />
          ))}
        </main>
      ) : !error && <Loading />}
    </div>
  )
}
