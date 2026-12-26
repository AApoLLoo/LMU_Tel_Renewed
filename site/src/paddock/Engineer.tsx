// The invited engineer: someone of another garage on the pit wall, until the end of a stint.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../api/useAuth'
import { Chat } from '../dashboard/Chat'
import type { Garage, GaragePc } from '../protocol'
import { isAlone } from '../solo'
import { Button } from '../ui/Button'
import { SelectField } from '../ui/Field'
import { Modal } from '../ui/Modal'
import { usePaddock } from './usePaddock'

const bar = 'flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-2 bg-rain/15 px-4 py-2 text-sm font-bold text-fg-1'

/** `stop` is for the leader. */
export function EngineerBanner({ engineer, stop }: { engineer: GaragePc; stop?: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  return (
    <div role="status" className={bar}>
      <span>{engineer.name} est {isAlone() ? 'à ton muret' : 'au muret'} jusqu'à la fin du relais</span>
      {stop && (
        <Button disabled={busy} onClick={async () => {
          setBusy(true)
          await stop()
          setBusy(false)
        }}>Arrêter</Button>
      )}
    </div>
  )
}

export function InviteToWall({ garage, current, invite, onClose }: {
  garage: Garage
  /** Who is there already, and leaves their place. */
  current: GaragePc | null
  invite: (pc: GaragePc) => Promise<unknown>
  onClose: () => void
}) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // They may leave meanwhile.
  const who = garage.pcs.find((p) => p.id === chosen) ?? garage.pcs[0]
  return (
    <Modal title={`Inviter ${garage.name} au muret`} onClose={onClose}>
      <div className="flex flex-col gap-3 text-sm text-fg-2">
        <p>L'invité lit et change {isAlone() ? 'ta stratégie et ton chat' : "la stratégie et le chat de l'équipe"}, même garage fermé, et rien de plus.</p>
        <p>Son accès se ferme tout seul à la fin du relais : à la prochaine sortie des stands, ou à la suivante si la voiture n'est pas en piste.</p>
        {current && <p>{current.name} laissera sa place.</p>}
        {garage.pcs.length > 1 && (
          <SelectField label="Qui ?" value={who?.id} onChange={(e) => setChosen(e.target.value)}>
            {garage.pcs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SelectField>
        )}
      </div>
      <div className="mt-4 flex justify-end gap-3">
        <Button onClick={onClose}>Annuler</Button>
        <Button variant="primary" disabled={busy || !who} onClick={async () => {
          setBusy(true)
          await invite(who!)
          onClose()
        }}>Inviter</Button>
      </div>
    </Modal>
  )
}

/** On my own dashboard, in the app: who is on my pit wall, whose pit wall waits for me, and the chat. */
export function PitWall({ team, leads }: { team: string; leads: boolean }) {
  const { client } = useAuth()
  const { state, settle } = usePaddock()
  const engineer = state?.paddock?.mine?.engineer ?? null
  // What was said can still be read once they are gone.
  const [met, setMet] = useState(false)
  if (engineer && !met) setMet(true)
  return (
    <>
      {engineer && <EngineerBanner engineer={engineer} stop={leads ? () => settle(() => client.thankEngineer(team), (m) => !m?.engineer) : undefined} />}
      {state?.paddock?.garages.filter((g) => g.visit?.engineer).map((g) => (
        <div key={g.id} role="status" className={bar}>
          <span>{g.name} t'invite à son muret jusqu'à la fin du relais</span>
          <Link to={`/paddock/${encodeURIComponent(g.id)}`} className="flex min-h-10 items-center rounded-[9px] bg-ink-raised px-4 font-medium hover:bg-ink-hover">Y aller</Link>
        </div>
      ))}
      {(met || !isAlone()) && <Chat />}
    </>
  )
}
