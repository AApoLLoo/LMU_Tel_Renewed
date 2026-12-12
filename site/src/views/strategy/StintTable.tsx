// The stint planner. Adjusting buttons show only on the selected row, to keep the table light.
import { tyreChange } from '../../engine/pitStop'
import type { Stint } from '../../engine/strategyEngine'
import type { Driver } from '../../engine/types'
import { seconds } from '../../format'
import { setNote, setStint, type RacePlan } from '../../strategy/plan'

type Edit = (fn: (p: RacePlan) => RacePlan) => void

const RATIOS = [0.8, 1.0, 1.2]
const small = 'h-8 min-w-8 rounded border border-slate-600 bg-slate-900 px-1.5 text-sm font-bold text-slate-200 hover:text-white'

export function StintTable({ stints, drivers, showEnergy, selected, onSelect, edit }: {
  stints: Stint[]
  drivers: Driver[]
  showEnergy: boolean
  selected: number | null
  onSelect: (id: number) => void
  edit: Edit
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="border-b border-white/10 text-xs font-bold uppercase tracking-widest text-slate-400">
          <tr>
            <th className="p-2 text-center">#</th>
            <th className="p-2">Tours</th>
            <th className="p-2">Longueur</th>
            <th className="p-2">Pilote</th>
            <th className="p-2 text-center">Carburant</th>
            {showEnergy && <th className="p-2 text-center text-cyan-300" title="Ratio carburant / énergie : carburant = énergie × ratio">Ratio</th>}
            {showEnergy && <th className="p-2 text-center text-cyan-300">Énergie</th>}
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
            const laps = (delta: number) => edit((p) => setStint(p, s.id, { laps: Math.min(100, Math.max(1, (s.lapsCount || 1) + delta)) }))
            return (
              <tr
                key={s.id}
                aria-label={`Relais ${n}`}
                aria-selected={isSel}
                onClick={() => onSelect(s.id)}
                className={`cursor-pointer border-b border-white/5 ${isSel ? 'bg-cyan-500/10 ring-1 ring-cyan-500/40' : s.isCurrent ? 'bg-blue-500/10' : 'hover:bg-white/5'} ${s.isDone ? 'opacity-60' : ''}`}
              >
                <td className="p-2 text-center">
                  <span className={`inline-flex h-7 w-7 items-center justify-center rounded text-xs font-bold ${s.isCurrent ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-200'}`}>{n}</span>
                </td>
                <td className="p-2 font-mono text-slate-300">{s.isDone ? 'fait' : `${s.startLap} → ${s.endLap}`}</td>
                <td className="p-2">
                  <span className="flex items-center gap-1">
                    {editable && <button type="button" className={small} aria-label="Un tour de moins" onClick={() => laps(-1)}>−</button>}
                    <span aria-label={`Tours du relais ${n}`} data-laps={s.lapsCount} className="min-w-10 text-center font-mono font-bold text-white">{s.isDone ? '—' : s.lapsCount}</span>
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
                      className="min-h-8 rounded bg-transparent font-bold text-white outline-none"
                    >
                      {!drivers.some((d) => d.user === s.driverId) && <option value={s.driverId}>{s.driverId || '—'}</option>}
                      {drivers.map((d) => <option key={d.user} value={d.user} className="bg-slate-900">{d.user}</option>)}
                    </select>
                  </span>
                </td>
                <td className="p-2 text-center font-mono text-slate-200">{s.isDone ? '—' : s.fuel}</td>
                {showEnergy && (
                  <td className="p-2 text-center">
                    {editable ? (
                      <span className="flex justify-center gap-1">
                        {RATIOS.map((r) => (
                          <button key={r} type="button" aria-label={`Ratio ${r * 100} %`} onClick={() => edit((p) => setStint(p, s.id, { fuel_energy_ratio: r }))}
                            className={`${small} ${s.fuelEnergyRatio === r ? 'border-cyan-400 text-cyan-200' : ''}`}>{r * 100}</button>
                        ))}
                      </span>
                    ) : (
                      <span className="font-mono text-cyan-200">{s.isDone ? '—' : (s.fuelEnergyRatio ?? 1).toFixed(2)}</span>
                    )}
                  </td>
                )}
                {showEnergy && <td className="p-2 text-center font-mono text-cyan-200">{s.isDone ? '—' : s.virtualEnergy}</td>}
                <td className="p-2 text-center">
                  {s.id === 0 ? <span className="text-slate-400">—</span> : (
                    <select
                      aria-label={`Pneus du relais ${n}`}
                      value={String(tyreChange(s.tyres))}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => { e.currentTarget.blur(); edit((p) => setStint(p, s.id, { tyres: e.target.value })) }}
                      className="min-h-8 rounded bg-transparent font-mono font-bold text-white outline-none"
                    >
                      {['4', '2', '0'].map((t) => <option key={t} value={t} className="bg-slate-900">{t}</option>)}
                    </select>
                  )}
                </td>
                <td className="p-2 text-center font-mono text-amber-200">{s.stopS === undefined ? '—' : seconds(s.stopS)}</td>
                <td className="p-2">
                  <input
                    key={s.note}
                    aria-label={`Note du relais ${n}`}
                    defaultValue={s.note}
                    disabled={s.isDone}
                    placeholder="…"
                    onBlur={(e) => e.target.value !== s.note && edit((p) => setNote(p, s.id, e.target.value))}
                    className="w-full min-w-24 border-b border-transparent bg-transparent text-slate-200 outline-none focus:border-blue-400"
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
