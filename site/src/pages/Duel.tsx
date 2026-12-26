// My race against another garage of the Paddock, side by side. Everything but fuel and tyres is read at home.
import { useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { SERVER_URL } from '../api/client'
import { useAuth } from '../api/useAuth'
import { carClass } from '../classes'
import { CONFIDENCE, lapTime, seconds, WAITING } from '../format'
import type { WebSocketLike } from '../live/connection'
import { useLive } from '../live/useLive'
import { useLiveStore } from '../live/useLiveStore'
import { carText } from '../paddock/car'
import { apart, readDuel, rivalOf, type DuelReading, type Side } from '../paddock/duel'
import { garageUrl, usePaddock } from '../paddock/usePaddock'
import type { Garage, MyGarage } from '../protocol'
import { isSolo } from '../solo'
import { Card } from '../ui/Card'
import { Loading } from '../ui/Loading'
import { Lines } from '../views/wall/Lines'

type MakeSocket = (url: string) => WebSocketLike

/** s/lap: less than this is a stable gap. */
const STABLE = 0.05
const RETRY_MS = 10_000
const socketUrl = (base: string) => `${base.replace(/^http/, 'ws')}/ws/site`

function trendText({ trend, gapS }: DuelReading): string {
  if (!trend || gapS === null) return 'Trois tours sans arrêt, et on saura qui gagne du terrain.'
  const { perLap } = trend
  if (Math.abs(perLap) <= STABLE) return 'Écart stable'
  const closing = gapS > 0 === perLap < 0
  const contact = closing ? `, contact dans environ ${Math.ceil(Math.abs(gapS / perLap))} tours` : ''
  return `On ${perLap < 0 ? 'gagne' : 'perd'} ${seconds(Math.abs(perLap))} par tour${contact}`
}

const stops = ({ v, stops }: Side) => `${v.pit_stops}${stops.length ? ` (${stops.map((s) => seconds(s.seconds, 0)).join(', ')})` : ''}`
const next = ({ next }: Side) => (next ? `tour ${next.lap}, confiance ${CONFIDENCE[next.confidence]}` : WAITING)

function Row({ label, title, cells }: { label: string; title?: string; cells: [ReactNode, ReactNode] }) {
  return (
    <tr className="border-t border-line">
      <th scope="row" title={title} className="py-2 pr-4 text-left font-normal text-fg-3">{label}</th>
      {cells.map((c, i) => <td key={i} className="py-2 pr-4 font-mono text-fg-1">{c}</td>)}
    </tr>
  )
}

function Fight({ mine, garage, makeSocket }: { mine: MyGarage; garage: Garage; makeSocket?: MakeSocket }) {
  const { token } = useAuth()
  const { store } = useLiveStore({ url: socketUrl(SERVER_URL), token, teamId: mine.team_id, makeSocket })
  const field = useLive(store, (s) => s.field)
  const history = useLive(store, (s) => s.fieldHistory)
  const session = useLive(store, (s) => s.session?.session_id ?? null)
  const car = useLive(store, (s) => s.car)
  const averages = useLive(store, (s) => s.averages)

  // The car once found: its driver may change, not the car.
  const [rival, setRival] = useState<{ id: number; session: string | null } | null>(null)
  const found = rivalOf(garage.live, field)
  if (found?.sameClass && (found.v.id !== rival?.id || session !== rival.session)) setRival({ id: found.v.id, session })
  const them = rival?.session === session ? rival?.id : undefined
  const reading = useMemo(() => (field && them !== undefined ? readDuel(field, history, them) : null), [field, history, them])
  const [last, setLast] = useState<DuelReading | null>(null)
  if (reading && reading !== last) setLast(reading)

  // Takes one of their places: only for a real duel.
  const open = garage.level === 'open' ? garage.visit : null
  const theirs = useLiveStore({ url: socketUrl(garageUrl(garage.id)), token: (reading && open?.token) ?? null, teamId: open?.team_id ?? '', light: true, retryMs: RETRY_MS, makeSocket })
  const theirCar = useLive(theirs.store, (s) => s.car)
  const theirAverages = useLive(theirs.store, (s) => s.averages)

  if (!last) return field ? <Card>{garage.name} n'est pas dans ta course en ce moment, ou pas dans ta classe.</Card> : <Card>En attente de ta course.</Card>
  const sides = [last.me, last.them] as const
  const cars = open && [carText(car, averages), carText(theirCar, theirAverages)] as const
  const row = (label: string, of: (s: Side) => ReactNode, title?: string) => <Row label={label} title={title} cells={[of(sides[0]), of(sides[1])]} />
  return (
    <>
      {!reading && <Card variant="info"><span role="status">{garage.name} n'est plus dans le classement de ta course. Voici ce qu'on en savait.</span></Card>}
      <Card>
        <p className="text-2xl font-semibold italic">{last.gapS === null && last.lapsApart === 0 ? 'Écart inconnu' : `Ils sont ${apart(last)}`}</p>
        <p className="mt-1 text-sm text-fg-2">{trendText(last)}</p>
        {last.curve.length > 1 && (
          <div className="mt-4">
            <Lines unit={(v) => seconds(v)} series={[{ label: 'Écart', color: '#8fb0ff', points: last.curve.map((p) => ({ x: p.lap, y: p.gap })) }]} />
            <p className="mt-1 text-xs text-fg-3">Au-dessus de zéro, ils sont devant.</p>
          </div>
        )}
      </Card>
      <Card>
        <table className="w-full text-sm">
          <thead className="text-left text-fg-2">
            <tr><td /><th scope="col" className="pb-2 font-semibold">Moi</th><th scope="col" className="pb-2 font-semibold">{garage.name}</th></tr>
          </thead>
          <tbody>
            {row('Pilote', (s) => <span className="font-sans">{s.v.driver}</span>)}
            {row('Place', (s) => (s.v.class_position === null ? WAITING : `P${s.v.class_position} ${carClass(s.v.class).label}`))}
            {row('Rythme', (s) => lapTime(s.paceS), 'Médiane des 5 derniers tours sans arrêt')}
            {row('Dernier tour', (s) => lapTime(s.v.last_lap_s))}
            {row('Meilleur tour', (s) => lapTime(s.v.best_lap_s))}
            {row('Arrêts', stops)}
            {row('Tours depuis le dernier', (s) => s.sinceStop ?? WAITING)}
            {row('Prochain arrêt probable', next)}
            {cars && <Row label="Essence" cells={[cars[0].fuel, cars[1].fuel]} />}
            {cars && (cars[0].energy ?? cars[1].energy) !== null && <Row label="Énergie" cells={[cars[0].energy ?? WAITING, cars[1].energy ?? WAITING]} />}
            {cars && <Row label="Pneus" cells={[cars[0].tyres, cars[1].tyres]} />}
          </tbody>
        </table>
        {open && theirs.rejected && <p className="mt-2 text-sm text-fg-2">{theirs.rejected.message}</p>}
      </Card>
    </>
  )
}

export function Duel({ makeSocket }: { makeSocket?: MakeSocket }) {
  const { garage: id = '' } = useParams()
  const { state } = usePaddock()
  if (!isSolo()) return <Navigate to="/" replace />
  if (!state) return <Loading className="p-6" />
  const garage = state.paddock?.garages.find((g) => g.id === id)
  if (!garage) return <Navigate to="/paddock" replace state={{ message: "Ce garage n'est plus là" }} />
  const mine = state.paddock?.mine
  return (
    <div className="enter mx-auto flex min-h-screen max-w-4xl flex-col gap-4 p-4 lg:px-6">
      <header className="flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2">
        <Link to="/paddock" aria-label="Paddock" className="rounded-lg py-2 text-sm font-bold text-fg-2 hover:text-fg-1">‹ Paddock</Link>
        <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold italic">Duel avec {garage.name}</h1>
      </header>
      {mine ? <Fight key={`${mine.team_id} ${id}`} mine={mine} garage={garage} makeSocket={makeSocket} /> : <Card>{garage.name} n'est pas dans ta course : tu relis une ancienne course.</Card>}
    </div>
  )
}
