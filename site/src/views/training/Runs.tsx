// The tests planned, the session cut into runs, and two of them compared.
import { useEffect, useMemo, useState } from 'react'
import { useDashboard, type TraceSession } from '../../dashboard/context'
import { measuredFrom, MIN_CLEAN, splitRuns } from '../../engine/runs'
import { sessionName } from '../../format'
import { useLive } from '../../live/useLive'
import type { PracticeTest, Training } from '../../protocol'
import { useStrategy } from '../../strategy/useStrategy'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Loading } from '../../ui/Loading'
import { Guided } from './Guided'
import { RunCompare } from './RunCompare'
import { RunList, type Row } from './RunList'
import { Tests } from './Tests'

export function Runs() {
  const { store, training, traces, readOnly, editStrategy, openTab } = useDashboard()
  const { edit } = useStrategy(store, editStrategy)
  const session = useLive(store, (s) => s.session)
  const live = session?.session_id ?? null
  const laps = useLive(store, (s) => s.laps)
  const lastRun = useLive(store, (s) => s.lastRun)
  const [sessions, setSessions] = useState<TraceSession[] | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [read, setRead] = useState<{ session: string; data: Training } | null>(null)
  const [tests, setTests] = useState<PracticeTest[]>([])
  const [chosen, setChosen] = useState<{ session: string; runs: number[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  const current = picked ?? live ?? sessions?.[0]?.id ?? null
  // Only the session on track gets new laps.
  const news = current === live ? laps : null

  useEffect(() => {
    let on = true
    traces?.sessions().then((s) => on && setSessions(s)).catch(() => on && setFailed(true))
    return () => { on = false }
  }, [traces, live, attempt])

  useEffect(() => {
    if (!training || !current) return
    let on = true
    training.load(current).then((data) => {
      if (!on) return
      setRead({ session: current, data })
      setFailed(false)
    }).catch(() => on && setFailed(true))
    return () => { on = false }
  }, [training, current, news, lastRun, attempt])

  // The run that just started may have taken the active test.
  useEffect(() => {
    if (!training || readOnly) return
    let on = true
    training.tests().then((t) => on && setTests(t)).catch(() => on && setFailed(true))
    return () => { on = false }
  }, [training, readOnly, lastRun, attempt])

  const data = read && read.session === current ? read.data : null
  const rows = useMemo<Row[]>(() => (data ? splitRuns(data.laps, data.runs) : []).map((r, i) => {
    const byDefault = tests.find((t) => t.id === r.run?.test_id)?.name ?? `Série ${i + 1}`
    return { ...r, n: i + 1, byDefault, name: r.run?.name || byDefault }
  }), [data, tests])

  if (!training) return <Card title="Entraînement"><p className="text-fg-2">Les séries se lisent depuis le serveur de l'équipe.</p></Card>

  // The last two runs, until others are chosen.
  const pair = chosen?.session === current ? chosen!.runs : rows.slice(-2).map((r) => r.firstLap)
  const checked = rows.filter((r) => pair.includes(r.firstLap))
  const [a, b] = checked
  const track = (current === live ? session?.track : sessions?.find((s) => s.id === current)?.track) ?? ''
  const measured = measuredFrom(checked, track)
  const prepare = () => {
    edit((p) => ({ ...p, measured }))
    openTab?.('stints')
  }
  const pick = (first: number) => current && setChosen({ session: current, runs: pair.includes(first) ? pair.filter((x) => x !== first) : [...pair, first].slice(-2) })
  const say = async (firstLap: number, said: { name?: string; note?: string }) => {
    if (!current) return
    await training.say(current, firstLap, said)
    // In a session recorded before runs were, the note has just made the run: read it.
    if (!data?.runs.some((r) => r.first_lap === firstLap)) return setAttempt((n) => n + 1)
    setRead((r) => r && { ...r, data: { ...r.data, runs: r.data.runs.map((x) => (x.first_lap === firstLap && x.session_id === current ? { ...x, ...said } : x)) } })
  }

  return (
    <div className={`enter grid items-start gap-4 ${readOnly ? '' : 'xl:grid-cols-[20rem_minmax(0,1fr)]'}`}>
      {!readOnly && <Tests tests={tests} onChange={setTests} rows={rows} />}
      <div className="enter flex min-w-0 flex-col gap-4">
        {!readOnly && data && current === live && <Guided key={live} session={live!} rows={rows} />}
        <section className="nmfs-panel flex flex-col gap-4 p-5">
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
            <h2 className="font-medium">Séries</h2>
            {sessions && sessions.length > 0 && (
              <select aria-label="Séance" className="min-h-10 min-w-0 rounded-[9px] border border-line bg-ink-bg px-3 text-sm" value={current ?? ''} onChange={(e) => setPicked(e.target.value)}>
                {sessions.map((s) => <option key={s.id} value={s.id}>{sessionName(s, live)}</option>)}
              </select>
            )}
          </div>
          {rows.length > 0 ? <RunList rows={rows} pair={pair} onPick={pick} onSay={readOnly ? null : say} />
            : failed ? (
              <div className="flex flex-wrap items-center gap-4">
                <p className="text-fg-2">Le serveur n'a pas envoyé les séries.</p>
                <Button onClick={() => { setFailed(false); setAttempt((n) => n + 1) }}>Réessayer</Button>
              </div>
            ) : data || (sessions && !current) ? (
              <p className="max-w-prose text-fg-2">
                Aucune série ici pour l'instant. Chaque sortie des stands en ouvre une, avec son rythme, sa consommation et l'usure de ses pneus. À partir de cinq tours propres dans deux séries, elles se comparent.
              </p>
            ) : <Loading />}
          {!readOnly && checked.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button disabled={!measured} onClick={prepare}>Utiliser pour la stratégie</Button>
              <p className="text-sm text-fg-2">
                {measured
                  ? `Prépare une course avec le rythme, l'usure et la consommation ${checked.length > 1 ? 'des séries cochées' : 'de la série cochée'}. Une course en cours garde ses propres mesures.`
                  : `Il faut au moins ${MIN_CLEAN} tours propres au total, sur la même voiture et la même piste, sèche ou mouillée.`}
              </p>
            </div>
          )}
        </section>
        {a && b && <RunCompare key={`${a.firstLap}-${b.firstLap}`} a={a} b={b} />}
      </div>
    </div>
  )
}
