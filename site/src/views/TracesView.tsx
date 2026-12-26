// Telemetry: which two laps are compared (the last one against the best by default), and their traces once loaded.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { LapSummary } from '../api/client'
import { useDashboard, type TraceSession } from '../dashboard/context'
import { compareLaps, type Aligned, type Trace } from '../engine/traces'
import { lapTime, SESSION_KIND, sessionName, WAITING } from '../format'
import { useSampled } from '../live/useLive'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Explorer } from './traces/Explorer'
import { Export } from './traces/Export'

interface Pick { session: string; lap: number | null }
interface Loaded extends Trace { driver: string }
interface Shown { a: Aligned; lap: Loaded; ref: Loaded; lapSel: { session: string; lap: number }; refSel: { session: string; lap: number } }

/** While the trace of a new lap has not arrived: ask again every RETRY_MS, RETRIES times at most. */
const RETRY_MS = 5000
const RETRIES = 12
const HOW_TO_RECORD =
  "Les traces viennent du bridge du pilote en piste. L'option « Enregistrer les tours » est désactivée par défaut : chaque pilote l'active dans les réglages de son bridge, et chaque tour bouclé s'affiche ici quelques secondes après."
const keyOf = (p: { session: string; lap: number }) => `${p.session}|${p.lap}`

function LapPicker({ what, sessions, track, current, live, laps, value, onSession, onLap }: {
  what: 'comparé' | 'de référence'; sessions: TraceSession[]; track: string | null; current: string | null; live: string | null
  laps: LapSummary[]; value: { session: string; lap: number } | null; onSession: (s: string) => void; onLap: (lap: number) => void
}) {
  // Sessions on today's circuit first, newest first within each.
  const sorted = [...sessions].sort((a, b) => Number(b.track === track) - Number(a.track === track))
  const field = 'min-h-10 min-w-0 rounded-[9px] border border-line bg-ink-bg px-3 text-sm'
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={what === 'comparé' ? 'Séance du tour' : 'Séance de référence'} className={field} value={value?.session ?? current ?? ''} onChange={(e) => onSession(e.target.value)}>
        {sorted.map((s) => (
          <option key={s.id} value={s.id}>
            {sessionName(s, live)}
          </option>
        ))}
      </select>
      <select aria-label={`Tour ${what}`} className={field} value={value?.lap ?? ''} onChange={(e) => onLap(Number(e.target.value))}>
        {!value && <option value="">{WAITING}</option>}
        {laps.filter((l) => l.has_samples).map((l) => (
          <option key={l.lap} value={l.lap}>{`Tour ${l.lap} · ${lapTime(l.lap_time)} · ${l.driver_name}${l.invalidated ? ' · invalidé' : ''}`}</option>
        ))}
      </select>
    </div>
  )
}

export default function TracesView() {
  const { store, traces, opened } = useDashboard()
  const state = useSampled(store, 2000)
  const live = state.session?.session_id ?? null
  const lastLap = live && state.laps.length ? state.laps[state.laps.length - 1]!.lap : null
  const [listed, setSessions] = useState<TraceSession[] | null>(null)
  const [lapsBy, setLapsBy] = useState<Record<string, LapSummary[]>>({})
  const [kept, setKept] = useState<Record<string, Loaded>>({})
  const [follow, setFollow] = useState(!opened)
  const [pick, setPick] = useState<Pick | null>(opened?.lap ?? null)
  const [refPick, setRefPick] = useState<Pick | null>(opened?.reference ?? null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [shown, setShown] = useState<Shown | null>(null)
  const asked = useRef(new Set<string>())

  // Without a session on track: the last one recorded.
  const sessions = listed ?? []
  const current = live ?? sessions.find((s) => s.laps > 0)?.id ?? null
  const track = state.session?.track ?? sessions.find((s) => s.id === current)?.track ?? null

  useEffect(() => {
    if (!traces) return
    let on = true
    traces.sessions().then((s) => on && setSessions(s)).catch(() => on && setFailed(true))
    return () => { on = false }
  }, [traces, live, attempt])

  // The session's laps, again at each new lap: its trace comes a little after the lap, so ask until it is there.
  useEffect(() => {
    if (!traces || !current) return
    let on = true
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => traces.laps(current).then((list) => {
      if (!on) return
      setLapsBy((m) => ({ ...m, [current]: list }))
      const arrived = lastLap === null || list.some((l) => l.lap >= lastLap && l.has_samples)
      if (!arrived && ++tries < RETRIES) timer = setTimeout(load, RETRY_MS)
    }).catch(() => on && setFailed(true))
    load()
    return () => { on = false; clearTimeout(timer) }
  }, [traces, current, lastLap, attempt])

  // The laps of another session, once it is picked.
  const others = [pick?.session, refPick?.session].filter((s): s is string => !!s && s !== current && !lapsBy[s]).join(',')
  useEffect(() => {
    if (!traces || !others) return
    for (const s of others.split(',')) traces.laps(s).then((list) => setLapsBy((m) => ({ ...m, [s]: list }))).catch(() => setFailed(true))
  }, [traces, others, attempt])

  const recorded = (s: string | null | undefined) => (s ? lapsBy[s] ?? [] : []).filter((l) => l.has_samples)
  const bestOf = (s: string, not?: number) =>
    recorded(s).filter((l) => !l.invalidated && l.lap_time && l.lap !== not).sort((a, b) => a.lap_time! - b.lap_time!)[0]?.lap ?? null
  const lastOf = (s: string) => recorded(s).at(-1)?.lap ?? null

  const lapSession = !follow && pick ? pick.session : current
  const lapNo = lapSession ? (!follow && pick?.lap != null ? pick.lap : lastOf(lapSession)) : null
  const lapSel = lapSession && lapNo !== null ? { session: lapSession, lap: lapNo } : null
  const refSession = refPick?.session ?? current
  // With a single lap recorded there is nothing to compare: it is shown against itself.
  const refNo = refSession ? (refPick?.lap ?? bestOf(refSession, lapSel?.session === refSession ? lapSel.lap : undefined) ?? (refPick ? lastOf(refSession) : lapSel?.lap ?? null)) : null
  const refSel = refSession && refNo !== null ? { session: refSession, lap: refNo } : null

  const wanted = [lapSel, refSel].filter((p): p is { session: string; lap: number } => p !== null).map(keyOf).join(',')
  useEffect(() => {
    if (!traces || !wanted) return
    for (const key of wanted.split(',')) {
      if (asked.current.has(key)) continue
      asked.current.add(key)
      const [session, lap] = [key.slice(0, key.lastIndexOf('|')), Number(key.slice(key.lastIndexOf('|') + 1))]
      traces.lap(session, lap)
        .then((u) => {
          setKept((k) => ({ ...k, [key]: { samples: u.samples, lapTime: u.lap_time, driver: u.driver_name } }))
          setFailed(false)
        })
        .catch(() => { asked.current.delete(key); setFailed(true) })
    }
  }, [traces, wanted, attempt])

  const lap = lapSel && kept[keyOf(lapSel)]
  const ref = refSel && kept[keyOf(refSel)]
  const aligned = useMemo(() => (lap && ref ? compareLaps(ref, lap) : null), [lap, ref])
  // The comparison on screen stays there while the next lap loads, with its cursor and its zoom.
  if (aligned && lap && ref && lapSel && refSel && shown?.a !== aligned) setShown({ a: aligned, lap, ref, lapSel, refSel })

  if (!traces) return <Card title="Télémétrie"><p className="text-fg-2">Les traces se lisent depuis le serveur de l'équipe.</p></Card>
  const retry = failed && !aligned && (
    <Card title="Le serveur n'a pas envoyé les tours">
      <Button onClick={() => { setFailed(false); setAttempt((n) => n + 1) }}>Réessayer</Button>
    </Card>
  )
  if (!current) {
    return retry || (
      <Card title={listed ? 'Aucun tour enregistré' : 'Télémétrie'}>
        <p className="max-w-prose text-fg-2">{listed ? HOW_TO_RECORD : 'Chargement des séances…'}</p>
      </Card>
    )
  }

  const nothingYet = lapsBy[current] !== undefined && recorded(current).length === 0 && !pick && !refPick
  const label = (p: { session: string; lap: number }) => (p.session === current ? '' : ` (${SESSION_KIND[sessions.find((s) => s.id === p.session)?.kind ?? ''] ?? 'autre séance'})`)

  return (
    <div className="enter flex flex-col gap-4">
      <section className="nmfs-panel flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-2 text-sm text-fg-2"><i aria-hidden className="h-0.5 w-4 bg-us" />Tour</span>
          <LapPicker what="comparé" sessions={sessions} track={track} current={current} live={live} laps={lapsBy[lapSession ?? ''] ?? []} value={lapSel}
            onSession={(s) => { setFollow(false); setPick({ session: s, lap: null }) }}
            onLap={(n) => { setFollow(false); setPick({ session: lapSession ?? current, lap: n }) }} />
          <label className="flex min-h-10 items-center gap-2 text-sm text-fg-2">
            <input type="checkbox" className="size-4" checked={follow} onChange={(e) => { setFollow(e.target.checked); if (e.target.checked) setPick(null) }} />
            Suivre le dernier tour
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-2 text-sm text-fg-2"><i aria-hidden className="h-0.5 w-4 bg-fg-3" />Référence</span>
          <LapPicker what="de référence" sessions={sessions} track={track} current={current} live={live} laps={lapsBy[refSession ?? ''] ?? []} value={refSel}
            onSession={(s) => setRefPick({ session: s, lap: null })} onLap={(n) => setRefPick({ session: refSession ?? current, lap: n })} />
        </div>
      </section>

      {retry || (nothingYet ? (
        <Card title="Aucune trace pour cette séance">
          <p className="max-w-prose text-fg-2">{HOW_TO_RECORD}</p>
        </Card>
      ) : lap && ref && !aligned ? (
        <Card><p className="text-fg-2">Ces deux tours ne couvrent pas la même partie du circuit : choisis-en un autre.</p></Card>
      ) : !shown ? (
        <Card><p className="text-fg-2">Chargement des traces…</p></Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-1">
          <p data-testid="traces-summary" className="text-sm text-fg-2">
            <b className="font-medium text-fg-1">Tour {shown.lapSel.lap}</b>{label(shown.lapSel)}, {shown.lap.driver}, <span className="font-mono text-fg-1">{lapTime(shown.lap.lapTime)}</span>
            {keyOf(shown.lapSel) === keyOf(shown.refSel) ? '. Pas encore d\'autre tour valide pour le comparer.' : (
              <>
                {' '}contre la référence : tour {shown.refSel.lap}{label(shown.refSel)}, {shown.ref.driver}, <span className="font-mono text-fg-1">{lapTime(shown.ref.lapTime)}</span>
                {shown.lap.lapTime !== null && shown.ref.lapTime !== null && (
                  <b className={`ml-3 font-mono font-medium ${shown.lap.lapTime > shown.ref.lapTime ? 'text-neg' : 'text-pos'}`}>{shown.lap.lapTime > shown.ref.lapTime ? '+' : '−'}{Math.abs(shown.lap.lapTime - shown.ref.lapTime).toFixed(3)} s</b>
                )}
              </>
            )}
          </p>
          <Export key={keyOf(shown.lapSel)} lap={shown.lapSel} track={sessions.find((s) => s.id === shown.lapSel.session)?.track ?? track ?? ''} at_ms={sessions.find((s) => s.id === shown.lapSel.session)?.started_at_ms ?? 0} />
          </div>
          <Explorer a={shown.a} lap={shown.lap} reference={shown.ref} />
        </>
      ))}
    </div>
  )
}
