// The next four stints, edited where they are read: − / + on the selected row, drive time as a bar per driver.
import { nextStopFuel } from '../../engine/inputs'
import { tyreChange, tyresUsed } from '../../engine/pitStop'
import { hhmm } from '../../engine/stintTimes'
import { duration, liters, WAITING } from '../../format'
import { nudgeLaps } from '../../strategy/plan'
import { Kbd } from '../../ui/Kbd'
import type { WallData } from './useWall'

const step = 'size-7 rounded-md border border-line bg-ink-raised text-fg-1 hover:bg-ink-hover'

export function UpcomingStints({ wall, selected, onSelect }: { wall: WallData; selected: number | null; onSelect: (id: number) => void }) {
  const { state, plan, data, input, next, drive, edit } = wall
  const rows = data.stints.filter((s) => !s.isDone).slice(0, 4)
  const max = plan.race.drive_max_s
  const sel = rows.find((s) => s.id === selected)
  const tyresAvailable = state.env?.tyres_available ?? null
  const nextFuel = next ? nextStopFuel(plan, state.car, next, data.activeFuelCons, input.currentLap) : null
  return (
    <section data-testid="upcoming" className="nmfs-panel p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-fg-2">Relais à venir</h2>
        {sel && (
          <span className="flex items-center gap-3 text-xs text-fg-3">
            Relais {sel.stopNum} sélectionné :
            <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> tours</span>
            <span><Kbd>Ctrl</Kbd> <Kbd>Z</Kbd> annuler</span>
          </span>
        )}
      </div>
      <table className="w-full text-left">
        <thead className="text-xs text-fg-3">
          <tr>
            <th className="py-1 font-normal">Relais</th><th className="font-normal">Relève</th><th className="font-normal">Pilote</th>
            <th className="text-right font-normal">Tours</th><th className="text-right font-normal">Carburant</th>
            <th className="pl-4 font-normal">Pneus</th><th className="font-normal">Temps de volant{max > 0 && ` (max ${duration(max)})`}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const isSel = s.id === selected
            const laps = (d: number) => edit((p) => nudgeLaps(p, s, d))
            const fuel = s.isCurrent ? WAITING : s.id !== next?.id ? s.fuel : nextFuel === null ? WAITING : `+${liters(nextFuel, 0)}`
            const tyres = tyreChange(s.tyres)
            const driven = drive.find((r) => r.user === s.driverId)?.driven ?? 0
            return (
              <tr key={s.id} aria-label={`Relais ${s.stopNum}`} aria-selected={isSel} onClick={() => onSelect(s.id)}
                className={`cursor-pointer border-t border-line ${isSel ? 'bg-ink-raised' : 'hover:bg-ink-raised/50'}`}>
                <td className="py-2 font-mono">{s.stopNum}</td>
                <td className="font-mono">{hhmm(wall.changeAt(s))}</td>
                <td>
                  <span className="mr-1.5 inline-block size-2 rounded-full" style={{ backgroundColor: s.driver.color }} aria-hidden />
                  {s.driverId || WAITING}{s.isCurrent && <span className="ml-1 text-fg-3">en piste</span>}{s.away && <span className="ml-1 text-xs text-flag">indisponible</span>}
                </td>
                <td className="text-right font-mono">
                  {isSel ? (
                    <span className="inline-flex items-center gap-1">
                      <button type="button" className={step} aria-label="Un tour de moins" onClick={(e) => { e.stopPropagation(); laps(-1) }}>−</button>
                      <span className="min-w-8 text-center">{s.ranLaps + s.lapsCount}</span>
                      <button type="button" className={step} aria-label="Un tour de plus" onClick={(e) => { e.stopPropagation(); laps(1) }}>+</button>
                    </span>
                  ) : `${wall.span(s).from + 1}–${wall.span(s).to}`}
                </td>
                <td className={`text-right font-mono ${s.isCurrent ? 'text-fg-3' : ''}`}>{fuel}</td>
                <td className={`pl-4 ${tyres === 0 || s.isCurrent ? 'text-fg-3' : s.wet ? 'text-rain' : ''}`}>{s.isCurrent ? WAITING : s.wet ? 'pluie' : tyres === 0 ? 'garder' : tyres}</td>
                <td>
                  <span className="flex items-center gap-2">
                    <span className="w-24 whitespace-nowrap font-mono">{duration(driven)}</span>
                    {max > 0 && (
                      <span className="h-1.5 w-24 overflow-hidden rounded-full bg-ink-raised">
                        <i className={`glide block h-full ${driven > max ? 'bg-neg' : ''}`} style={{ width: `${Math.min(100, (driven / max) * 100)}%`, backgroundColor: driven > max ? undefined : s.driver.color }} />
                      </span>
                    )}
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {tyresAvailable !== null && <p className="mt-3 text-xs text-fg-3">Pneus : {tyresUsed(data.stints)} sur {tyresAvailable} à l'arrivée si le plan tient</p>}
    </section>
  )
}
