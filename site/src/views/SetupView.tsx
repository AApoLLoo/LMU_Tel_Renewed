// Setup: the car in the garage, every setup driven, and new ones made from the game's files.
import { useState } from 'react'
import { useDashboard } from '../dashboard/context'
import type { KnownSetup } from '../engine/library'
import { Chips } from '../ui/Chips'
import { Car } from './setup/Car'
import { Library } from './setup/Library'
import { Maker } from './setup/Maker'

export default function SetupView() {
  const { driven, game } = useDashboard()
  const [part, setPart] = useState('car')
  const [from, setFrom] = useState<KnownSetup | null>(null)
  const make = (s: KnownSetup) => { setFrom(s); setPart('make') }
  const parts = [
    { id: 'car', label: 'Ma voiture', view: <Car /> },
    ...(driven ? [{ id: 'library', label: 'Mes setups', view: <Library driven={driven} game={game} onMake={game && make} /> }] : []),
    ...(driven && game ? [{ id: 'make', label: 'Créer un setup', view: <Maker key={from?.id} driven={driven} game={game} from={from} /> }] : []),
  ]
  return (
    <div className="flex flex-col gap-4">
      <Chips label="Parties du setup" items={parts} value={part} onChange={(p) => { setFrom(null); setPart(p) }} />
      {parts.find((p) => p.id === part)?.view}
    </div>
  )
}
