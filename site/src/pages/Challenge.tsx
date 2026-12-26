// One challenge: its ranking, and two of its laps side by side.
import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { useAuth } from '../api/useAuth'
import { carClass } from '../classes'
import { contests, toPost, type Contest } from '../engine/challenges'
import { compareLaps, type Trace } from '../engine/traces'
import { lapTime } from '../format'
import { useBests, useGhosts } from '../paddock/useGhosts'
import { usePaddock } from '../paddock/usePaddock'
import type { Ghost } from '../protocol'
import { isSolo } from '../solo'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { SelectField } from '../ui/Field'
import { Loading } from '../ui/Loading'
import { Explorer } from '../views/traces/Explorer'

/** A lap never changes: it is read once. */
function useTraces(wanted: string[]) {
  const { client } = useAuth()
  const [kept, setKept] = useState<Record<string, Trace>>({})
  const [failed, setFailed] = useState(false)
  const missing = wanted.filter((id) => !kept[id]).join(',')
  useEffect(() => {
    let on = true
    for (const id of missing ? missing.split(',') : []) {
      client.ghost(id).then((l) => {
        if (!on) return
        setKept((k) => ({ ...k, [id]: { samples: l.samples, lapTime: l.lap_time } }))
        setFailed(false)
      }).catch(() => on && setFailed(true))
    }
    return () => { on = false }
  }, [client, missing])
  return { kept, failed }
}

function Compare({ laps, me }: { laps: Ghost[]; me: string }) {
  const [picked, setPicked] = useState<{ lap?: string; ref?: string }>({})
  const known = (id: string | undefined) => laps.find((g) => g.id === id)
  // Mine, or the runner-up, against the best of the others. Alone, a lap is shown against itself.
  const lap = known(picked.lap) ?? laps.find((g) => g.pc === me) ?? laps[1] ?? laps[0]!
  const ref = known(picked.ref) ?? laps.find((g) => g !== lap) ?? lap
  const { kept, failed } = useTraces([...new Set([lap.id, ref.id])])
  const [a, b] = [kept[lap.id], kept[ref.id]]
  const aligned = useMemo(() => (a && b ? compareLaps(b, a) : null), [a, b])
  const options = laps.map((g) => <option key={g.id} value={g.id}>{g.name}, {lapTime(g.lap_time_s)}</option>)
  return (
    <>
      <section className="nmfs-panel flex flex-wrap items-end gap-4 px-5 py-4">
        <SelectField label="Tour" value={lap.id} onChange={(e) => setPicked({ ...picked, lap: e.target.value })}>{options}</SelectField>
        <SelectField label="Référence" value={ref.id} onChange={(e) => setPicked({ ...picked, ref: e.target.value })}>{options}</SelectField>
      </section>
      {aligned && a && b ? <Explorer a={aligned} lap={a} reference={b} />
        : failed ? <Card>Ce tour ne s'ouvre pas : il est peut-être encore en route.</Card>
          : a && b ? <Card>Ces deux tours ne couvrent pas la même partie du circuit : choisis-en un autre.</Card> : <Loading />}
    </>
  )
}

function Ranking({ contest: { challenge, laps, coming }, me, withdraw }: { contest: Contest; me: string; withdraw: (id: string) => Promise<unknown> }) {
  const [asking, setAsking] = useState<string | null>(null)
  const mine = [...laps, ...coming].filter((g) => g.pc === me)
  // The author of a challenge may have beaten it since: what goes is then the answer.
  const own = mine.find((g) => g !== challenge) ?? (challenge.pc === me ? challenge : null)
  const what = own === challenge ? 'ce défi' : 'mon tour'
  return (
    <Card title="Classement">
      <ol aria-label="Classement" className="flex flex-col gap-1">
        {laps.map((g, i) => (
          <li key={g.id} className={`flex flex-wrap items-baseline gap-x-4 rounded-[9px] px-3 py-2 ${g.pc === me ? 'bg-ink-raised' : ''}`}>
            <span className="w-5 tabular-nums text-fg-3">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate font-medium text-fg-1">{g.name}</span>
            <span className="order-last basis-full truncate pl-9 text-sm text-fg-2 sm:order-none sm:min-w-0 sm:basis-auto sm:pl-0">{g.vehicle}</span>
            <span className="w-20 text-right tabular-nums text-fg-1">{lapTime(g.lap_time_s)}</span>
            <span className="w-16 text-right tabular-nums text-fg-2">{i ? `+${(g.lap_time_s - laps[0]!.lap_time_s).toFixed(3)}` : ''}</span>
          </li>
        ))}
      </ol>
      {coming.map((g) => <p key={g.id} className="mt-2 text-sm text-fg-2">Le tour de {g.name} arrive.</p>)}
      {own && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {asking === own.id
            ? <>
              <p className="text-sm text-fg-2">{own === challenge ? 'Les réponses partent avec lui, chez tout le monde.' : 'Il disparaît chez tout le monde.'}</p>
              <Button variant="danger" onClick={async () => { await withdraw(own.id); setAsking(null) }}>Oui, le retirer</Button>
              <Button variant="ghost" onClick={() => setAsking(null)}>Non</Button>
            </>
            : <Button variant="ghost" onClick={() => setAsking(own.id)}>Retirer {what}</Button>}
        </div>
      )}
    </Card>
  )
}

export function Challenge() {
  const { id = '' } = useParams()
  const { state, error: lost } = usePaddock()
  const { list, error, send, withdraw } = useGhosts()
  const bests = useBests(state?.paddock?.mine?.team_id ?? null)
  const [busy, setBusy] = useState(false)
  if (!isSolo() || (state && !state.paddock)) return <Navigate to="/paddock" replace />
  const wrong = error ?? lost
  const contest = list && contests(list).find((c) => c.challenge.id === id)
  if (list && !contest && !list.problem) return <Navigate to="/paddock/defis" replace state={{ message: 'Ce défi a été retiré' }} />
  const better = contest && bests && toPost(contest, list.me, bests)
  return (
    <div className="enter mx-auto flex min-h-screen max-w-[1800px] flex-col gap-4 p-4 lg:px-6">
      <header className="flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2">
        <Link to="/paddock/defis" aria-label="Les défis" className="rounded-lg py-2 text-sm font-bold text-fg-2 hover:text-fg-1">‹ Les défis</Link>
        <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold italic">{contest ? `${contest.challenge.track} ${carClass(contest.challenge.class).label}` : 'Défi'}</h1>
        {better && <Button variant="primary" disabled={busy} onClick={async () => { setBusy(true); await send(better, id); setBusy(false) }}>Envoyer mon {lapTime(better.lap_time_s)}</Button>}
      </header>
      {wrong && <Card variant="alert"><span role="alert">{wrong}</span></Card>}
      {contest && list ? <>
        <Ranking contest={contest} me={list.me} withdraw={withdraw} />
        {contest.laps.length > 0 && <Compare laps={contest.laps} me={list.me} />}
      </> : !wrong && <Loading />}
    </div>
  )
}
