// The stint planner. Adjusting buttons show only on the selected row, to keep the table light.
import { tyreChange } from '../../engine/pitStop'
import type { Stint } from '../../engine/strategyEngine'
import type { Driver } from '../../engine/types'
import { seconds } from '../../format'
import { nudgeLaps, setNote, setStint, type RacePlan } from '../../strategy/plan'

type Edit = (fn: (p: RacePlan) => RacePlan) => void

/** Four rain tyres. */
const WET = 'pluie'
const small = 'h-8 min-w-8 rounded border border-line bg-ink-bg px-1.5 text-sm font-bold text-fg-1 hover:text-fg-1'

export function StintTable({ stints, drivers, showEnergy, selected, onSelect, edit, changeAt }: {
  stints: Stint[]
  /** Local hh:mm the stint's driver took or takes the car. */
  changeAt: (s: Stint) => string
  drivers: Driver[]
  showEnergy: boolean
  selected: number | null
  onSelect: (id: number) => void
  edit: Edit
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="border-b border-line text-sm font-medium text-fg-2">
          <tr>
            <th className="p-2 text-center">#</th>
            <th className="p-2" title="Heure du changement de pilote : réelle pour les relais passés, prévue pour les autres">Relève</th>
            <th className="p-2">Tours</th>
            <th className="p-2">Longueur</th>
            <th className="p-2">Pilote</th>
            <th className="p-2 text-center">Carburant</th>
            {showEnergy && <th className="p-2 text-center text-fg-1">Énergie</th>}
            <th className="p-2 text-center" title="Pneus changés à l'arrêt avant le relais">Pneus</th>
            <th className="p-2 text-center" title="Arrêt avant le relais, d'après les temps du stand du jeu">Arrêt</th>
            <th className="p-2">Notes</th>
          </tr>
        </thead>
        <tbody>
          {stints.map((s) => {
            const isSel = s.id === selected
            const editable = isSel && !s.isDone
            const n = s.stopNum
            const laps = (delta: number) => edit((p) => nudgeLaps(p, s, delta))
            return (
              <tr
                key={s.id}
                aria-label={`Relais ${n}`}
                aria-selected={isSel}
                onClick={() => onSelect(s.id)}
                className={`cursor-pointer border-b border-line ${isSel ? 'bg-us/10 ring-1 ring-us/40' : s.isCurrent ? 'bg-us/10' : 'hover:bg-ink-raised'} ${s.isDone ? 'opacity-60' : ''}`}
              >
                <td className="p-2 text-center">
                  <span className={`inline-flex h-7 w-7 items-center justify-center rounded text-xs font-bold ${s.isCurrent ? 'bg-us text-ink-bg' : 'bg-ink-raised text-fg-1'}`}>{n}</span>
                </td>
                <td className="p-2 font-mono text-fg-1">{changeAt(s)}</td>
                <td className="whitespace-nowrap p-2 font-mono text-fg-2">{s.isDone ? 'fait' : `${s.startLap - s.ranLaps + 1} → ${s.endLap}`}</td>
                <td className="p-2">
                  <span className="flex items-center gap-1">
                    {editable && <button type="button" className={small} aria-label="Un tour de moins" onClick={() => laps(-1)}>−</button>}
                    <span aria-label={`Tours du relais ${n}`} data-laps={s.ranLaps + s.lapsCount} className="min-w-10 text-center font-mono font-bold text-fg-1">{s.isDone ? '—' : s.ranLaps + s.lapsCount}</span>
                    {editable && <button type="button" className={small} aria-label="Un tour de plus" onClick={() => laps(1)}>+</button>}
                  </span>
                </td>
                <td className="p-2">
                  <span className="flex items-center gap-2">
                    <span className="h-6 w-1 shrink-0 rounded-full" style={{ backgroundColor: s.driver.color }} />
                    <select
                      aria-label={`Pilote du relais ${n}`}
                      value={s.driverId}
                      disabled={s.isDone}
                      onChange={(e) => { e.currentTarget.blur(); edit((p) => setStint(p, s.id, { driver: e.target.value })) }}
                      className="min-h-8 rounded bg-transparent font-medium text-fg-1"
                    >
                      {!drivers.some((d) => d.user === s.driverId) && <option value={s.driverId}>{s.driverId || '—'}</option>}
                      {drivers.map((d) => <option key={d.user} value={d.user} className="bg-ink-bg">{d.user}</option>)}
                    </select>
                    {s.away && <span className="text-xs text-flag">indisponible</span>}
                  </span>
                </td>
                <td className="p-2 text-center font-mono text-fg-1">{s.isDone ? '—' : s.fuel}</td>
                {showEnergy && <td className="p-2 text-center font-mono text-fg-1">{s.isDone ? '—' : s.virtualEnergy}</td>}
                <td className="p-2 text-center">
                  {s.id === 0 ? <span className="text-fg-3">—</span> : (
                    <select
                      aria-label={`Pneus du relais ${n}`}
                      value={s.wet ? WET : String(tyreChange(s.tyres))}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        e.currentTarget.blur()
                        const wet = e.target.value === WET
                        edit((p) => setStint(p, s.id, { tyres: wet ? '4' : e.target.value, wet: wet || undefined }))
                      }}
                      className={`min-h-8 rounded bg-transparent font-mono ${s.wet ? 'text-rain' : 'text-fg-1'}`}
                    >
                      {['4', '2', '0', WET].map((t) => <option key={t} value={t} className="bg-ink-bg">{t}</option>)}
                    </select>
                  )}
                </td>
                <td className="whitespace-nowrap p-2 text-center font-mono text-fg-1">{s.stopS === undefined ? '—' : seconds(s.stopS)}</td>
                <td className="p-2">
                  <input
                    key={s.note}
                    aria-label={`Note du relais ${n}`}
                    defaultValue={s.note}
                    disabled={s.isDone}
                    placeholder="…"
                    onBlur={(e) => e.target.value !== s.note && edit((p) => setNote(p, s.id, e.target.value))}
                    className="w-full min-w-24 border-b border-transparent bg-transparent text-fg-1 outline-none focus:border-us"
                  />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
