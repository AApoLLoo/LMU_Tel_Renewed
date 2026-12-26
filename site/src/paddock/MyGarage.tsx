import { useState } from 'react'
import { isAlone } from '../solo'
import type { GarageLevel, MyGarage as Mine } from '../protocol'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextField } from '../ui/Field'
import { MySetups, type Offer } from './Setups'

const LEVELS: { id: GarageLevel; label: string; shows: string }[] = [
  { id: 'closed', label: 'Fermé', shows: "Les autres voient ton garage, et rien de ce qui s'y passe." },
  { id: 'timing', label: 'Discret', shows: 'Les autres voient ce que le classement du jeu montre à tous : places, tours, arrêts, voitures sur la carte. Ni carburant, ni pneus.' },
  { id: 'open', label: 'Ouvert', shows: 'Les autres voient ton tableau de bord depuis ta dernière séance. Jamais la stratégie, le chat ni les anciennes séances.' },
]

/** What the others see of this PC. In a team, the leader decides for all. */
export function MyGarage({ mine, seenBy, canChange, change, offer }: {
  mine: Mine
  seenBy: number
  canChange: boolean
  change: (g: { name?: string; level?: GarageLevel }) => Promise<unknown>
  offer: Offer
}) {
  // What was just asked, until it is known to be so.
  const [asked, setAsked] = useState<GarageLevel | null>(null)
  const [name, setName] = useState('')
  const level = LEVELS.find((l) => l.id === (asked ?? mine.level))!
  const choose = async (id: GarageLevel) => {
    setAsked(id)
    await change({ level: id })
    setAsked(null)
  }
  return (
    <Card title="Mon garage">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <p className="min-w-0 flex-1">
          <span className="block truncate text-lg font-semibold italic text-fg-1">{mine.name}</span>
          <span className="text-sm text-fg-2">{seenBy === 0 ? "Personne d'autre n'est là" : `${seenBy} PC d'autres garages sont là`}</span>
        </p>
        {canChange ? (
          <div role="group" aria-label="Ce que les autres voient" className="flex gap-1 rounded-[9px] bg-ink-bg p-1">
            {LEVELS.map((l) => (
              <button key={l.id} type="button" aria-pressed={l === level} disabled={asked !== null} onClick={() => choose(l.id)}
                className={`min-h-10 rounded-[7px] px-4 text-sm font-medium transition-colors duration-150 ${l === level ? 'bg-fg-1 text-ink-bg' : 'text-fg-2 hover:bg-ink-raised hover:text-fg-1'}`}>
                {l.label}
              </button>
            ))}
          </div>
        ) : <p className="font-medium text-fg-1">{level.label}</p>}
      </div>
      <p className="mt-3 text-sm text-fg-2">{level.shows}{!canChange && " Le chef de l'équipe choisit."}</p>
      {isAlone() && <MySetups mine={mine} offer={offer} />}
      {canChange && !isAlone() && (
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={async (e) => {
          e.preventDefault()
          await change({ name })
          setName('')
        }}>
          <TextField label="Nom du garage" placeholder={mine.name} maxLength={32} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim()}>Renommer</Button>
        </form>
      )}
    </Card>
  )
}
