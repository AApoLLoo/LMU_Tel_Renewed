// One driver's best lap and evenness with a car on a circuit, month after month.
import { useState } from 'react'
import { useDashboard } from '../../dashboard/context'
import { useAsk } from '../../dashboard/useAsk'
import { carName, progress, weather } from '../../engine/progress'
import { MIN_CLEAN } from '../../engine/runs'
import { dateText, lapTime, seconds, WAITING } from '../../format'
import type { DrivenRun } from '../../protocol'
import { Failed } from '../../ui/Failed'
import { Loading } from '../../ui/Loading'
import { Lines } from '../wall/Lines'

const field = 'min-h-10 min-w-0 max-w-full rounded-[9px] border border-line bg-ink-bg px-3 text-sm'
const monthText = (month: string) => new Date(`${month}-15T12:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
const withCar = (r: DrivenRun) => `${r.track} · ${carName(r.vehicle)}`

export function Progress({ driven }: { driven: () => Promise<DrivenRun[]> }) {
  const { me } = useDashboard()
  const { data, error, again } = useAsk(driven)
  const [who, setWho] = useState<string | null>(null)
  const [what, setWhat] = useState<string | null>(null)
  // The latest first: what was last driven is shown.
  const dry = (data ?? []).filter((r) => weather(r) === 'dry' && r.laps_s.length).sort((a, b) => b.at_ms - a.at_ms)
  const drivers = [...new Set(dry.map((r) => r.driver))]
  const driver = drivers.find((d) => d === who) ?? drivers.find((d) => d === me) ?? drivers[0]
  const own = dry.filter((r) => r.driver === driver)
  const choices = [...new Set(own.map(withCar))]
  const choice = choices.find((c) => c === what) ?? choices[0]
  const { months, days } = progress(own.filter((r) => withCar(r) === choice))

  return (
    <section className="enter nmfs-panel flex flex-col gap-4 p-5">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">Progrès</h2>
        <div className="flex min-w-0 flex-wrap gap-2">
          {drivers.length > 1 && <select aria-label="Pilote" className={field} value={driver} onChange={(e) => setWho(e.target.value)}>{drivers.map((d) => <option key={d}>{d}</option>)}</select>}
          {choices.length > 0 && <select aria-label="Circuit et voiture" className={field} value={choice} onChange={(e) => setWhat(e.target.value)}>{choices.map((c) => <option key={c}>{c}</option>)}</select>}
        </div>
      </div>
      {error ? <Failed why="Le serveur n'a pas envoyé tes tours." onRetry={again} />
        : !data ? <Loading />
        : !months.length ? <p className="max-w-prose text-fg-2">Aucun tour valide sur piste sèche pour l'instant. Roule, et ton meilleur temps se suit ici, par circuit et par voiture.</p>
        : (
          <>
            {days.length > 1 && <Lines series={[{ label: 'Meilleur tour de chaque journée', color: '#4f86ff', points: days.map((d) => ({ x: d.ms, y: d.bestS })) }]} unit={lapTime} span={(a, b) => `${dateText(a)} – ${dateText(b)}`} />}
            <div className="overflow-x-auto">
              <table className="w-full max-w-3xl text-sm">
                <thead className="text-xs text-fg-3">
                  <tr className="text-right">
                    <th className="pb-2 text-left font-normal">Mois</th>
                    <th className="pb-2 pl-4 font-normal">Meilleur tour</th>
                    <th className="pb-2 pl-4 font-normal">Contre le meilleur d'avant</th>
                    <th className="pb-2 pl-4 font-normal">Écart entre tes tours</th>
                    <th className="pb-2 pl-4 font-normal">Tours propres</th>
                  </tr>
                </thead>
                <tbody>
                  {[...months].reverse().map((m) => (
                    <tr key={m.month} className="border-t border-line text-right font-mono">
                      <th scope="row" className="py-2 text-left font-sans font-medium first-letter:uppercase">{monthText(m.month)}</th>
                      <td className="py-2 pl-4">{lapTime(m.bestS)}</td>
                      <td className={`py-2 pl-4 ${m.gainS === null ? 'text-fg-3' : m.gainS < 0 ? 'text-pos' : 'text-fg-2'}`}>{m.gainS === null ? WAITING : `${m.gainS < 0 ? '−' : '+'}${Math.abs(m.gainS).toFixed(3)} s`}</td>
                      <td className="py-2 pl-4">{seconds(m.evenS, 2)}</td>
                      <td className="py-2 pl-4">{m.laps}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="max-w-prose text-sm text-fg-3">Piste sèche seulement. L'écart entre tes tours vient des séries d'au moins {MIN_CLEAN} tours propres&nbsp;: plus il est petit, plus tu es régulier.</p>
          </>
        )}
    </section>
  )
}
