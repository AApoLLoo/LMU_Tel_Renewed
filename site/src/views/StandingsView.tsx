// Live timing: the whole field, redrawn on field packets (2 Hz) only.
import { CLASS_COLOR, CLASS_LABEL, classKey, type ClassKey } from '../classes'
import { useDashboard } from '../dashboard/context'
import { fraction, gap, lapTime, sectorTime, WAITING } from '../format'
import { useLive } from '../live/useLive'
import { usePrefs } from '../prefs'
import type { FieldVehicle } from '../protocol'
import { Card } from '../ui/Card'

const FINISH: Record<number, string> = { 1: 'arrivé', 2: 'abandon', 3: 'disqualifié' }

const gapText = (seconds: number | null, lapsBehind: number | null) =>
  lapsBehind !== null && lapsBehind > 0 ? `+${lapsBehind} T` : seconds !== null && seconds > 0 ? gap(seconds) : WAITING

function ClassTag({ k }: { k: ClassKey }) {
  return (
    <span className="inline-flex min-w-9 justify-center rounded px-1 text-xs font-bold text-black" style={{ backgroundColor: CLASS_COLOR[k] }}>
      {CLASS_LABEL[k]}
    </span>
  )
}

function Row({ v, bestOverall, classBest }: { v: FieldVehicle; bestOverall: number | null; classBest: number[] }) {
  const k = classKey(v.class)
  const best = v.best_lap_s !== null && v.best_lap_s === bestOverall
  return (
    <tr
      aria-current={v.is_player ? 'true' : undefined}
      className={`border-b border-white/5 ${v.is_player ? 'border-l-4 border-l-blue-400 bg-blue-500/20 font-bold text-white' : 'text-slate-200'}`}
    >
      <td className="px-2 py-1.5 text-right">{v.position ?? WAITING}</td>
      <td className="px-2 py-1.5 text-right text-slate-300">{v.class_position ?? WAITING}</td>
      <td className="px-2 py-1.5"><ClassTag k={k} /></td>
      <td className="max-w-48 truncate px-2 py-1.5 font-sans">
        {v.driver}
        {v.vehicle !== v.driver && <span className="ml-2 text-xs text-slate-400">{v.vehicle}</span>}
        {v.in_garage ? <span className="ml-2 rounded bg-slate-700 px-1 text-xs font-bold">GARAGE</span>
          : v.in_pits && <span className="ml-2 rounded bg-amber-600 px-1 text-xs font-bold text-black">STAND</span>}
        {FINISH[v.finish_status] && <span className="ml-2 text-xs text-slate-400">{FINISH[v.finish_status]}</span>}
      </td>
      <td className="px-2 py-1.5 text-right">{v.laps ?? WAITING}</td>
      <td className="px-2 py-1.5 text-right">{gapText(v.gap_leader_s, v.laps_behind_leader)}</td>
      <td className="px-2 py-1.5 text-right">{gapText(v.gap_next_s, v.laps_behind_next)}</td>
      <td className="px-2 py-1.5 text-right">{lapTime(v.last_lap_s)}</td>
      {(v.last_sectors_s ?? [null, null, null]).map((t, i) => (
        <td key={i} className={`px-2 py-1.5 text-right ${t !== null && t === classBest[i] ? 'text-emerald-300' : ''}`}>{sectorTime(t)}</td>
      ))}
      <td className={`px-2 py-1.5 text-right ${best ? 'text-fuchsia-300' : ''}`}>{lapTime(v.best_lap_s)}</td>
      <td className="px-2 py-1.5 text-right">{v.pit_stops}</td>
      <td className={`px-2 py-1.5 text-right ${v.penalties > 0 ? 'text-red-300' : ''}`}>{v.penalties}</td>
      {/* Fuel is only known for our own car. */}
      <td className="px-2 py-1.5 text-right">{v.is_player ? fraction(v.fuel_fraction) : ''}</td>
    </tr>
  )
}

export default function StandingsView() {
  const { store } = useDashboard()
  const field = useLive(store, (s) => s.field)
  const [prefs, setPrefs] = usePrefs()
  if (!field) return <Card title="Live"><p className="text-sm text-slate-300">en attente du classement : il arrive avec les données du bridge.</p></Card>

  const present = [...new Set(field.vehicles.map((v) => classKey(v.class)))]
  const filter = prefs.classFilter.filter((c) => present.includes(c as ClassKey))
  const shown = field.vehicles
    .filter((v) => !filter.length || filter.includes(classKey(v.class)))
    .sort((a, b) => (a.position ?? 999) - (b.position ?? 999))
  const bests = field.vehicles.map((v) => v.best_lap_s).filter((t): t is number => t !== null && t > 0)
  const bestOverall = bests.length ? Math.min(...bests) : null
  // Best last sector of each class, highlighted in green.
  const classBest = new Map<ClassKey, number[]>()
  for (const v of field.vehicles) {
    const best = classBest.get(classKey(v.class)) ?? [Infinity, Infinity, Infinity]
    ;(v.last_sectors_s ?? []).forEach((t, i) => { if (t !== null && t < best[i]!) best[i] = t })
    classBest.set(classKey(v.class), best)
  }
  const toggle = (k: ClassKey) => setPrefs({ classFilter: filter.includes(k) ? filter.filter((c) => c !== k) : [...filter, k] })
  const chip = (on: boolean) => `min-h-9 rounded-lg border px-3 text-sm font-bold ${on ? 'border-blue-400 bg-blue-600 text-white' : 'border-slate-600 text-slate-200 hover:bg-white/10'}`

  return (
    <Card>
      <div className="mb-3 flex flex-wrap gap-2">
        <button type="button" aria-pressed={!filter.length} className={chip(!filter.length)} onClick={() => setPrefs({ classFilter: [] })}>Toutes</button>
        {present.map((k) => (
          <button key={k} type="button" aria-pressed={filter.includes(k)} className={chip(filter.includes(k))} onClick={() => toggle(k)}>{CLASS_LABEL[k]}</button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-sm tabular-nums">
          <thead className="border-b border-white/10 text-xs uppercase tracking-wider text-slate-300">
            <tr>
              <th className="px-2 py-1 text-right">Pos</th>
              <th className="px-2 py-1 text-right" title="Position dans la classe">Cl.</th>
              <th className="px-2 py-1 text-left">Classe</th>
              <th className="px-2 py-1 text-left">Pilote</th>
              <th className="px-2 py-1 text-right">Tours</th>
              <th className="px-2 py-1 text-right">Leader</th>
              <th className="px-2 py-1 text-right">Devant</th>
              <th className="px-2 py-1 text-right">Dernier</th>
              <th className="px-2 py-1 text-right">S1</th>
              <th className="px-2 py-1 text-right">S2</th>
              <th className="px-2 py-1 text-right">S3</th>
              <th className="px-2 py-1 text-right">Meilleur</th>
              <th className="px-2 py-1 text-right">Arrêts</th>
              <th className="px-2 py-1 text-right">Pén.</th>
              <th className="px-2 py-1 text-right">Carb.</th>
            </tr>
          </thead>
          <tbody>{shown.map((v) => <Row key={v.id} v={v} bestOverall={bestOverall} classBest={classBest.get(classKey(v.class))!} />)}</tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-400">T = tours de retard · en violet, le meilleur tour de la course · en vert, le meilleur secteur de la classe sur le dernier tour · carburant connu pour ta voiture seulement.</p>
    </Card>
  )
}
