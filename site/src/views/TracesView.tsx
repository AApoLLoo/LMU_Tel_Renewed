// Traces: the last recorded lap against the reference, where the time goes, corner by corner; any two laps on demand.
import { useEffect, useRef, useState } from 'react'
import type { LapSummary } from '../api/client'
import { useDashboard, type TraceSession } from '../dashboard/context'
import { compareLaps, cornerLosses, reasonOf, type Trace } from '../engine/traces'
import { lapTime, WAITING } from '../format'
import { useSampled } from '../live/useLive'
import { Card } from '../ui/Card'
import { TraceCharts } from './traces/TraceCharts'

interface Pick { session: string; lap: number | null }
interface Loaded extends Trace { driver: string }

/** While the trace of a new lap has not arrived: ask again every RETRY_MS, RETRIES times at most. */
const RETRY_MS = 5000
const RETRIES = 12
const KIND: Record<string, string> = { race: 'Course', practice: 'Essais', qualify: 'Qualifications', warmup: 'Warm-up' }
const keyOf = (p: { session: string; lap: number }) => `${p.session}|${p.lap}`
/** The sign of the rounded value, so a 0.3 never reads +0. */
const signedNum = (v: number, digits: number, unit: string) => {
  const r = Number(v.toFixed(digits))
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(digits)} ${unit}`
}
const signed = (v: number, digits = 2) => signedNum(v, digits, 's')

function LapPicker({ what, sessions, track, current, laps, value, onSession, onLap }: {
  what: 'comparé' | 'de référence'; sessions: TraceSession[]; track: string | null; current: string | null
  laps: LapSummary[]; value: { session: string; lap: number } | null; onSession: (s: string) => void; onLap: (lap: number) => void
}) {
  // Sessions on today's circuit first, newest first within each.
  const sorted = [...sessions].sort((a, b) => Number(b.track === track) - Number(a.track === track))
  const field = 'min-h-8 rounded border border-line bg-ink-raised px-2 text-sm'
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={what === 'comparé' ? 'Séance du tour' : 'Séance de référence'} className={field} value={value?.session ?? current ?? ''} onChange={(e) => onSession(e.target.value)}>
        {sorted.map((s) => (
          <option key={s.id} value={s.id}>
            {s.id === current ? 'Séance en cours' : `${KIND[s.kind] ?? s.kind} · ${s.track} · ${new Date(s.started_at_ms).toLocaleDateString('fr-FR')}`}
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
  const { store, traces } = useDashboard()
  const state = useSampled(store, 2000)
  const current = state.session?.session_id ?? null
  const track = state.session?.track ?? null
  const lastLap = state.laps.length ? state.laps[state.laps.length - 1]!.lap : null
  const [sessions, setSessions] = useState<TraceSession[]>([])
  const [lapsBy, setLapsBy] = useState<Record<string, LapSummary[]>>({})
  const [kept, setKept] = useState<Record<string, Loaded>>({})
  const [follow, setFollow] = useState(true)
  const [pick, setPick] = useState<Pick | null>(null)
  const [refPick, setRefPick] = useState<Pick | null>(null)
  const asked = useRef(new Set<string>())

  useEffect(() => {
    if (!traces) return
    let live = true
    traces.sessions().then((s) => live && setSessions(s)).catch(() => {})
    return () => { live = false }
  }, [traces, current])

  // Today's laps, again at each new lap: its trace comes a little after the lap, so ask until it is there.
  useEffect(() => {
    if (!traces || !current) return
    let live = true
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => traces.laps(current).then((list) => {
      if (!live) return
      setLapsBy((m) => ({ ...m, [current]: list }))
      const arrived = lastLap === null || list.some((l) => l.lap >= lastLap && l.has_samples)
      if (!arrived && ++tries < RETRIES) timer = setTimeout(load, RETRY_MS)
    }).catch(() => {})
    load()
    return () => { live = false; clearTimeout(timer) }
  }, [traces, current, lastLap])

  // The laps of another session, once it is picked.
  const others = [pick?.session, refPick?.session].filter((s): s is string => !!s && s !== current && !lapsBy[s]).join(',')
  useEffect(() => {
    if (!traces || !others) return
    for (const s of others.split(',')) traces.laps(s).then((list) => setLapsBy((m) => ({ ...m, [s]: list }))).catch(() => {})
  }, [traces, others])

  const recorded = (s: string | null | undefined) => (s ? lapsBy[s] ?? [] : []).filter((l) => l.has_samples)
  const bestOf = (s: string, not?: number) =>
    recorded(s).filter((l) => !l.invalidated && l.lap_time && l.lap !== not).sort((a, b) => a.lap_time! - b.lap_time!)[0]?.lap ?? null
  const lastOf = (s: string) => recorded(s).at(-1)?.lap ?? null

  const lapSession = !follow && pick ? pick.session : current
  const lapNo = lapSession ? (!follow && pick?.lap != null ? pick.lap : lastOf(lapSession)) : null
  const lapSel = lapSession && lapNo !== null ? { session: lapSession, lap: lapNo } : null
  const refSession = refPick?.session ?? current
  const refNo = refSession ? (refPick?.lap ?? bestOf(refSession, lapSel?.session === refSession ? lapSel.lap : undefined)) : null
  const refSel = refSession && refNo !== null ? { session: refSession, lap: refNo } : null

  const wanted = [lapSel, refSel].filter((p): p is { session: string; lap: number } => p !== null).map(keyOf).join(',')
  useEffect(() => {
    if (!traces || !wanted) return
    for (const key of wanted.split(',')) {
      if (asked.current.has(key)) continue
      asked.current.add(key)
      const [session, lap] = [key.slice(0, key.lastIndexOf('|')), Number(key.slice(key.lastIndexOf('|') + 1))]
      traces.lap(session, lap)
        .then((u) => setKept((k) => ({ ...k, [key]: { samples: u.samples, lapTime: u.lap_time, driver: u.driver_name } })))
        .catch(() => asked.current.delete(key))
    }
  }, [traces, wanted])

  if (!traces) return <Card title="Traces"><p className="text-fg-2">Les traces se lisent depuis le serveur de l'équipe.</p></Card>
  if (!current) return <Card title="Traces"><p className="text-fg-2">En attente d'une séance.</p></Card>

  const lap = lapSel && kept[keyOf(lapSel)]
  const ref = refSel && kept[keyOf(refSel)]
  const aligned = lap && ref ? compareLaps(ref, lap) : null
  const corners = aligned ? cornerLosses(aligned) : []
  const worst = [...corners].sort((a, b) => b.lossS - a.lossS).filter((c) => c.lossS > 0).slice(0, 3)
  const nothingYet = lapsBy[current] !== undefined && recorded(current).length === 0 && !pick && !refPick
  const label = (p: { session: string; lap: number }) => (p.session === current ? '' : ` (${KIND[sessions.find((s) => s.id === p.session)?.kind ?? ''] ?? 'autre séance'})`)

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-fg-3">Tour</span>
            <LapPicker what="comparé" sessions={sessions} track={track} current={current} laps={lapsBy[lapSession ?? ''] ?? []} value={lapSel}
              onSession={(s) => { setFollow(false); setPick({ session: s, lap: null }) }}
              onLap={(n) => { setFollow(false); setPick({ session: lapSession ?? current, lap: n }) }} />
            <label className="flex items-center gap-1.5 text-sm text-fg-2">
              <input type="checkbox" checked={follow} onChange={(e) => { setFollow(e.target.checked); if (e.target.checked) setPick(null) }} />
              Suivre le dernier tour
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-fg-3">Référence</span>
            <LapPicker what="de référence" sessions={sessions} track={track} current={current} laps={lapsBy[refSession ?? ''] ?? []} value={refSel}
              onSession={(s) => setRefPick({ session: s, lap: null })} onLap={(n) => setRefPick({ session: refSession ?? current, lap: n })} />
          </div>
        </div>
      </Card>

      {nothingYet ? (
        <Card title="Aucune trace pour cette séance">
          <p className="text-fg-2">
            Les traces viennent du bridge du pilote en piste. L'option « Enregistrer les tours » est désactivée par défaut : chaque pilote l'active dans les réglages de son bridge, et chaque tour bouclé s'affiche ici quelques secondes après.
          </p>
        </Card>
      ) : !aligned || !lap || !ref || !lapSel || !refSel ? (
        <Card><p className="text-fg-2">Chargement des traces…</p></Card>
      ) : (
        <>
          <Card>
            <div data-testid="traces-summary" className="flex flex-col gap-1">
              <p className="text-sm">
                <b className="font-mono">Tour {lapSel.lap}</b>{label(lapSel)} · {lap.driver} · <span className="font-mono">{lapTime(lap.lapTime)}</span>
                <span className="text-fg-3"> contre la </span>
                référence : tour {refSel.lap}{label(refSel)} · {ref.driver} · <span className="font-mono">{lapTime(ref.lapTime)}</span>
                {lap.lapTime !== null && ref.lapTime !== null && (
                  <b className={`ml-2 font-mono ${lap.lapTime > ref.lapTime ? 'text-neg' : 'text-pos'}`}>{signed(lap.lapTime - ref.lapTime, 3)}</b>
                )}
              </p>
              {worst.length > 0 && (
                <p className="text-sm text-fg-2">
                  Où le temps se perd : {worst.map((c) => `V${c.n} ${signed(c.lossS)}${reasonOf(c) ? ` (${reasonOf(c)})` : ''}`).join(' · ')}
                </p>
              )}
            </div>
          </Card>
          <Card><TraceCharts a={aligned} corners={corners} /></Card>
          <Card title="Virages">
            <table data-testid="corners" className="w-full text-sm">
              <thead className="text-left text-xs text-fg-3">
                <tr>
                  <th className="p-2 font-normal">Virage</th><th className="p-2 text-right font-normal">Temps</th><th className="p-2 font-normal">Ce qui change</th>
                  <th className="p-2 text-right font-normal">Freinage</th><th className="p-2 text-right font-normal">Vitesse mini</th><th className="p-2 text-right font-normal">Gaz à fond</th>
                </tr>
              </thead>
              <tbody>
                {corners.map((c) => (
                  <tr key={c.n} className="border-t border-line">
                    <td className="p-2 font-mono font-bold">V{c.n}</td>
                    <td className={`p-2 text-right font-mono ${c.lossS > 0.005 ? 'text-neg' : c.lossS < -0.005 ? 'text-pos' : 'text-fg-3'}`}>{signed(c.lossS)}</td>
                    <td className="p-2 text-fg-2">{reasonOf(c) || 'pareil'}</td>
                    <td className="p-2 text-right font-mono text-fg-2">{c.brakeDiffM === null ? WAITING : signedNum(c.brakeDiffM, 0, 'm')}</td>
                    <td className="p-2 text-right font-mono text-fg-2">{signedNum(c.minSpeedDiff, 0, 'km/h')}</td>
                    <td className="p-2 text-right font-mono text-fg-2">{c.throttleDiffM === null ? WAITING : signedNum(c.throttleDiffM, 0, 'm')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-fg-3">Freinage et gaz : en mètres, négatif plus tôt que la référence. Les pertes des virages s'additionnent à l'écart du tour.</p>
          </Card>
        </>
      )}
    </div>
  )
}
