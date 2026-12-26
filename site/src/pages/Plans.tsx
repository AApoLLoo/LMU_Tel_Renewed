// The plans of the Paddock, each one over the race it was made for.
import { useMemo } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../api/useAuth'
import { carClass } from '../classes'
import { ranked } from '../engine/sealed'
import { PlanLines } from '../paddock/PlanLines'
import { usePaddock } from '../paddock/usePaddock'
import { useSeal } from '../paddock/useSeal'
import type { Seal } from '../protocol'
import { isSolo } from '../solo'
import { Badge } from '../ui/Badge'
import { Card } from '../ui/Card'
import { Loading } from '../ui/Loading'

interface Row { id: string; name: string; class: string | null; seal: Seal }

function Plan({ row: { name, class: cls, seal }, best }: { row: Row; best: boolean }) {
  const about = [seal.class_position !== null && `P${seal.class_position}${cls ? ` ${carClass(cls).label}` : ''}`, seal.track].filter(Boolean).join(' · ')
  return (
    <article className="nmfs-panel flex flex-col gap-3 p-4">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold italic text-fg-1">{name}</h2>
        <p className="text-sm text-fg-2">{about}</p>
        {best && <Badge tone="success">Le plan le plus juste</Badge>}
      </header>
      {seal.opened && seal.plan ? <PlanLines seal={seal} plan={seal.plan} /> : <p className="text-sm text-fg-2">Plan sous scellés depuis le tour {seal.lap}. Il s'ouvre à l'arrivée.</p>}
    </article>
  )
}

export function Plans() {
  const { client } = useAuth()
  const { state, error } = usePaddock()
  const info = state?.paddock
  const team = info?.mine?.team_id ?? null
  const load = useMemo(() => (team === null ? null : () => client.seal(team)), [client, team])
  const { seal } = useSeal(load)
  if (!isSolo() || (state && !info)) return <Navigate to="/paddock" replace />

  const rows: Row[] = seal && info?.mine ? [{ id: '', name: info.mine.name, class: null, seal }] : []
  for (const g of info?.garages ?? []) if (g.seal) rows.push({ id: g.id, name: g.name, class: g.live?.class || null, seal: g.seal })
  const { best, order } = ranked(rows)
  return (
    <div className="enter mx-auto flex min-h-screen max-w-6xl flex-col gap-4 p-4 lg:px-6">
      <header className="flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2">
        <Link to="/paddock" aria-label="Le Paddock" className="rounded-lg py-2 text-sm font-bold text-fg-2 hover:text-fg-1">‹ Le Paddock</Link>
        <h1 className="text-2xl font-semibold italic">Les plans</h1>
      </header>
      {error && <Card variant="alert"><span role="alert">{error}</span></Card>}
      {order.map((row) => <Plan key={row.id} row={row} best={row === best} />)}
      {info ? !order.length && <Card>Aucun plan pour l'instant. Pendant une course, l'onglet Stratégie permet de mettre le tien sous scellés : personne ne le lit avant l'arrivée.</Card> : !error && <Loading />}
    </div>
  )
}
