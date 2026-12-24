// Live timing: the whole field, redrawn on field packets (2 Hz) only.
import { carClass, raceClasses, type CarClass } from '../classes'
import { useDashboard } from '../dashboard/context'
import { fraction, gapText, lapTime, sectorTime, WAITING } from '../format'
import { useLive } from '../live/useLive'
import { usePrefs } from '../prefs'
import type { FieldVehicle } from '../protocol'
import { Card } from '../ui/Card'
import { useLastChange, useSlidingRows } from '../ui/motion'
import { PlaceChange } from '../ui/PlaceChange'

const FINISH: Record<number, string> = { 1: 'arrivé', 2: 'abandon', 3: 'disqualifié' }

function ClassTag({ k }: { k: CarClass }) {
  return (
    <span className="inline-flex min-w-9 justify-center rounded px-1 text-xs font-bold text-black" style={{ backgroundColor: k.color }}>
      {k.label}
    </span>
  )
}

function Row({ v, bestOverall, classBest }: { v: FieldVehicle; bestOverall: number | null; classBest: number[] }) {
  const k = carClass(v.class)
  const best = v.best_lap_s !== null && v.best_lap_s === bestOverall
  const place = useLastChange(v.position)
  const moved = place === null || v.position === null ? '' : v.position < place ? 'flash-won' : 'flash-lost'
  const bestWas = useLastChange(v.best_lap_s)
  return (
    <tr
      aria-current={v.is_player ? 'true' : undefined}
      className={`border-b border-line ${v.is_player ? 'bg-us/15 font-bold text-fg-1' : 'text-fg-1'} ${moved}`}
    >
      <td className="whitespace-nowrap px-2 py-1.5 text-right"><span className="inline-block w-7 text-left text-xs"><PlaceChange was={place} now={v.position} /></span>{v.position ?? WAITING}</td>
      <td className="px-2 py-1.5 text-right text-fg-2">{v.class_position ?? WAITING}</td>
      <td className="px-2 py-1.5"><ClassTag k={k} /></td>
      <td className="max-w-48 truncate px-2 py-1.5 font-sans">
        {v.driver}
        {v.vehicle !== v.driver && <span className="ml-2 text-xs text-fg-3">{v.vehicle}</span>}
        {v.in_garage ? <span className="ml-2 rounded bg-ink-raised px-1 text-xs font-bold">Garage</span>
          : v.in_pits && <span className="ml-2 rounded bg-flag px-1 text-xs font-bold text-black">Stand</span>}
        {FINISH[v.finish_status] && <span className="ml-2 text-xs text-fg-3">{FINISH[v.finish_status]}</span>}
      </td>
      <td className="px-2 py-1.5 text-right">{v.laps ?? WAITING}</td>
      <td className="px-2 py-1.5 text-right">{gapText(v.gap_leader_s, v.laps_behind_leader)}</td>
      <td className="px-2 py-1.5 text-right">{gapText(v.gap_next_s, v.laps_behind_next)}</td>
      <td className="px-2 py-1.5 text-right">{lapTime(v.last_lap_s)}</td>
      {(v.last_sectors_s ?? [null, null, null]).map((t, i) => (
        <td key={i} className={`px-2 py-1.5 text-right ${t !== null && t === classBest[i] ? 'text-pos' : ''}`}>{sectorTime(t)}</td>
      ))}
      <td key={v.best_lap_s} className={`px-2 py-1.5 text-right ${best ? 'text-best' : ''} ${best && bestWas !== null ? 'flash-record' : ''}`}>{lapTime(v.best_lap_s)}</td>
      <td className="px-2 py-1.5 text-right">{v.pit_stops}</td>
      <td className={`px-2 py-1.5 text-right ${v.penalties > 0 ? 'text-neg' : ''}`}>{v.penalties}</td>
      {/* Fuel is only known for our own car. */}
      <td className="px-2 py-1.5 text-right">{v.is_player ? fraction(v.fuel_fraction) : ''}</td>
    </tr>
  )
}

export default function StandingsView() {
  const { store } = useDashboard()
  const field = useLive(store, (s) => s.field)
  const [prefs, setPrefs] = usePrefs()
  const rows = useSlidingRows<HTMLTableSectionElement>()
  if (!field) return <Card title="Classement"><p className="text-sm text-fg-2">en attente du classement : il arrive avec les données du bridge.</p></Card>

  const classes = raceClasses(field.vehicles)
  const filter = prefs.classFilter.filter((c) => classes.some((k) => k.id === c))
  const shown = field.vehicles
    .filter((v) => !filter.length || filter.includes(carClass(v.class).id))
    .sort((a, b) => (a.position ?? 999) - (b.position ?? 999))
  const bests = field.vehicles.map((v) => v.best_lap_s).filter((t): t is number => t !== null && t > 0)
  const bestOverall = bests.length ? Math.min(...bests) : null
  // Best last sector of each class, highlighted in green.
  const classBest = new Map<string, number[]>()
  for (const v of field.vehicles) {
    const best = classBest.get(carClass(v.class).id) ?? [Infinity, Infinity, Infinity]
    ;(v.last_sectors_s ?? []).forEach((t, i) => { if (t !== null && t < best[i]!) best[i] = t })
    classBest.set(carClass(v.class).id, best)
  }
  const toggle = (k: string) => setPrefs({ classFilter: filter.includes(k) ? filter.filter((c) => c !== k) : [...filter, k] })
  const chip = (on: boolean) => `min-h-9 rounded-md px-3 text-sm transition-colors duration-150 ${on ? 'bg-ink-hover text-fg-1' : 'text-fg-2 hover:text-fg-1'}`

  return (
    <Card>
      <div role="group" aria-label="Classes" className="mb-3 inline-flex flex-wrap gap-1 rounded-[10px] bg-ink-bg p-1">
        <button type="button" aria-pressed={!filter.length} className={chip(!filter.length)} onClick={() => setPrefs({ classFilter: [] })}>Toutes</button>
        {classes.map((k) => (
          <button key={k.id} type="button" aria-pressed={filter.includes(k.id)} className={chip(filter.includes(k.id))} onClick={() => toggle(k.id)}>{k.label}</button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-sm tabular-nums">
          <thead className="border-b border-line text-xs text-fg-2">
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
          <tbody ref={rows}>{shown.map((v) => <Row key={v.id} v={v} bestOverall={bestOverall} classBest={classBest.get(carClass(v.class).id)!} />)}</tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-fg-3">T = tours de retard · en violet, le meilleur tour de la course · en vert, le meilleur secteur de la classe sur le dernier tour · carburant connu pour ta voiture seulement.</p>
    </Card>
  )
}
