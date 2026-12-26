import { useState } from 'react'
import { Link } from 'react-router-dom'
import { carClass } from '../classes'
import { duration, lapTime, momentText, SESSION_KIND } from '../format'
import type { Garage, GarageLive } from '../protocol'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { TheirSetups } from './Setups'

/** What is not known is not shown. */
function Live({ live }: { live: GarageLive }) {
  const cls = live.class && carClass(live.class).label
  const times = [['Meilleur', live.best_lap_s], ['Dernier', live.last_lap_s]] as const
  return (
    <>
      <p className="font-medium text-fg-1">{[SESSION_KIND[live.kind], live.track].filter(Boolean).join(', ')}</p>
      {live.class_position !== null ? <p>P{live.class_position} en {cls} sur {live.class_cars}</p> : cls && <p>{cls}</p>}
      <p>{live.driver} au volant</p>
      {live.remaining_s !== null && <p>reste {duration(live.remaining_s)}</p>}
      {times.map(([label, s]) => s !== null && <p key={label}>{label} <span className="tabular-nums text-fg-1">{lapTime(s)}</span></p>)}
      {(live.in_pits || live.yellow) && (
        <p className="flex flex-wrap gap-2 pt-1">
          {live.in_pits && <Badge>Aux stands</Badge>}
          {live.yellow && <Badge tone="warning">Drapeau jaune</Badge>}
        </p>
      )}
    </>
  )
}

function status(g: Garage, now: number): string | null {
  if (g.no_direct) return 'Pas de liaison directe possible entre vos deux connexions Internet'
  if (!g.here) return `Dernière présence : ${momentText(g.seen_ms, now)}`
  if (!g.visit) return 'Garage fermé'
  return g.live ? null : 'Personne en piste'
}

export function GarageCard({ garage: g, now, rival }: {
  garage: Garage
  now: number
  /** In my own race, in my class or in another one. */
  rival?: { sameClass: boolean } | null
}) {
  const said = status(g, now)
  const [reading, setReading] = useState(false)
  return (
    <section className={`nmfs-panel flex flex-col gap-1 p-4 text-sm text-fg-2 ${g.here ? '' : 'opacity-60'}`}>
      <h2 className="truncate text-lg font-semibold italic text-fg-1" title={g.name}>{g.name}</h2>
      {g.live && <Live live={g.live} />}
      {said && <p>{said}</p>}
      {g.seal && (g.seal.opened
        ? <p><Link to="/paddock/plans" className="underline underline-offset-4 hover:text-fg-1">Plan ouvert</Link></p>
        : <p>Plan sous scellés depuis le tour {g.seal.lap}</p>)}
      {rival && <p className="pt-1"><Badge tone="info">Dans ta course</Badge></p>}
      {g.visit && (
        <div className="mt-auto flex gap-2 pt-2">
          <Link to={`/paddock/${encodeURIComponent(g.id)}`} aria-label={`Visiter ${g.name}`} className="flex min-h-10 flex-1 items-center justify-center rounded-[9px] bg-ink-raised px-4 text-fg-1 hover:bg-ink-hover">
            Visiter
          </Link>
          {rival?.sameClass && <Link to={`/paddock/duel/${encodeURIComponent(g.id)}`} aria-label={`Duel avec ${g.name}`} className="flex min-h-10 items-center rounded-[9px] bg-ink-raised px-4 text-fg-1 hover:bg-ink-hover">Duel</Link>}
          {g.setups > 0 && <Button variant="ghost" aria-label={`Setups de ${g.name} (${g.setups})`} onClick={() => setReading(true)}>Setups ({g.setups})</Button>}
        </div>
      )}
      {reading && <TheirSetups garage={g} onClose={() => setReading(false)} />}
    </section>
  )
}
