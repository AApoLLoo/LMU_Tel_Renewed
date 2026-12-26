// The challenges of the Paddock: laps left by one driver for the others to beat, whenever they drive.
import { useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { carClass } from '../classes'
import { contests, toPost, type Contest } from '../engine/challenges'
import { gap, lapTime, momentText } from '../format'
import { useBests, useGhosts } from '../paddock/useGhosts'
import { usePaddock } from '../paddock/usePaddock'
import type { BestLap } from '../protocol'
import { isSolo } from '../solo'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Loading } from '../ui/Loading'
import { Modal } from '../ui/Modal'
import { useNow } from '../useNow'

const PODIUM = 3

function Choice({ bests, onPick, onClose }: { bests: BestLap[] | null; onPick: (b: BestLap) => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Modal title="Lancer un défi" onClose={onClose}>
      {!bests ? <Loading /> : !bests.length ? (
        <p className="text-sm text-fg-2">Aucun tour à proposer. Il faut un tour valide et chronométré, roulé avec « Enregistrer mes tours » activé dans les Réglages de l'appli.</p>
      ) : (
        <>
          <p className="text-sm text-fg-2">Choisis un de tes meilleurs tours : les autres auront son temps et sa télémétrie, et rien d'autre de ta séance.</p>
          <ul className="mt-3 flex max-h-96 flex-col gap-2 overflow-y-auto">
            {bests.map((b) => (
              <li key={`${b.track} ${b.class}`}>
                <button type="button" disabled={busy} aria-label={`${b.track}, ${carClass(b.class).label}, ${b.vehicle}, ${lapTime(b.lap_time_s)}`}
                  onClick={async () => { setBusy(true); await onPick(b); onClose() }}
                  className="flex w-full items-center justify-between gap-4 rounded-[9px] bg-ink-raised px-4 py-2 text-left hover:bg-ink-hover disabled:opacity-50">
                  <span className="min-w-0"><span className="block truncate font-medium text-fg-1">{b.track}</span><span className="block truncate text-sm text-fg-2">{carClass(b.class).label}, {b.vehicle}</span></span>
                  <span className="tabular-nums text-fg-1">{lapTime(b.lap_time_s)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  )
}

function ContestCard({ contest, me, bests, now, send }: { contest: Contest; me: string; bests: BestLap[]; now: number; send: (b: BestLap) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  const { challenge, laps, coming } = contest
  const better = toPost(contest, me, bests)
  const place = laps.findIndex((g) => g.pc === me)
  const title = `${challenge.track} ${carClass(challenge.class).label}`
  return (
    <article className="nmfs-panel flex flex-col gap-3 p-4 text-sm text-fg-2">
      <header>
        <h2 className="text-lg font-semibold italic text-fg-1"><Link to={`/paddock/defis/${encodeURIComponent(challenge.id)}`} className="hover:underline">{title}</Link></h2>
        <p>Lancé par {challenge.pc === me ? 'toi' : challenge.name} {momentText(challenge.at_ms, now)}</p>
      </header>
      <ol className="flex flex-col gap-1">
        {laps.map((g, i) => (i < PODIUM || i === place) && (
          <li key={g.id} className={`flex items-baseline gap-3 ${g.pc === me ? 'text-fg-1' : ''}`}>
            <span className="w-5 tabular-nums text-fg-3">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{g.name}</span>
            <span className="tabular-nums text-fg-1">{i ? gap(g.lap_time_s - laps[0]!.lap_time_s) : lapTime(g.lap_time_s)}</span>
          </li>
        ))}
      </ol>
      {coming.length > 0 && <p>{coming.length === 1 ? `Le tour de ${coming[0]!.name} arrive.` : `${coming.length} tours arrivent.`}</p>}
      {better && <Button className="mt-auto" disabled={busy} onClick={async () => { setBusy(true); await send(better); setBusy(false) }}>Envoyer mon {lapTime(better.lap_time_s)}</Button>}
    </article>
  )
}

export function Challenges() {
  const { state, error: lost } = usePaddock()
  const { list, error, send } = useGhosts()
  const info = state?.paddock
  const bests = useBests(info?.mine?.team_id ?? null)
  const said = (useLocation().state as { message?: string } | null)?.message
  const [choosing, setChoosing] = useState(false)
  const now = useNow(60_000)
  if (!isSolo() || (state && !info)) return <Navigate to="/paddock" replace />
  const all = list && contests(list)
  const wrong = error ?? lost
  return (
    <div className="enter mx-auto flex min-h-screen max-w-6xl flex-col gap-4 p-4 lg:px-6">
      <header className="flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2">
        <Link to="/paddock" aria-label="Le Paddock" className="rounded-lg py-2 text-sm font-bold text-fg-2 hover:text-fg-1">‹ Le Paddock</Link>
        <h1 className="min-w-0 flex-1 text-2xl font-semibold italic">Les défis</h1>
        <Button variant="primary" onClick={() => setChoosing(true)}>Lancer un défi</Button>
      </header>
      {said && <Card variant="alert">{said}</Card>}
      {wrong && <Card variant="alert"><span role="alert">{wrong}</span></Card>}
      {all && list && (all.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {all.map((c) => <ContestCard key={c.challenge.id} contest={c} me={list.me} bests={bests ?? []} now={now} send={(b) => send(b, c.challenge.id)} />)}
        </div>
      ) : <Card>Aucun défi pour l'instant. Laisse un de tes meilleurs tours : les autres essaieront de le battre, même un autre jour.</Card>)}
      {!all && !wrong && <Loading />}
      {choosing && <Choice bests={bests} onPick={(b) => send(b, null)} onClose={() => setChoosing(false)} />}
    </div>
  )
}
