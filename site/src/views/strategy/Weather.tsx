// What the forecast asks of the plan: when to change tyres, and a second plan ready to follow when the rain comes.
import type { RacePlan, Scenario } from '../../strategy/plan'
import { addScenario, editScenario, MAX_SCENARIOS } from '../../strategy/plan'
import { targetSavePct, type ScenarioBase } from '../../engine/scenario'
import { wetPlan, type raceRain } from '../../engine/weather'
import { trackTime } from '../../format'
import { Button } from '../../ui/Button'

const NAME = 'Plan pluie'
const pct = (p: number) => `${Math.round(p * 100)} %`

export function Weather({ base, rain, plan, edit, tod }: {
  base: ScenarioBase
  rain: ReturnType<typeof raceRain>
  plan: RacePlan
  edit: (fn: (p: RacePlan) => RacePlan) => void
  /** Time of day on track `s` seconds from now (from the start, before the race). */
  tod: (s: number) => number
}) {
  const savePct = targetSavePct(base, plan.target)
  const wet = rain && wetPlan(base, { stints: plan.stints, savePct }, rain.periods, rain.onWets)
  const old = plan.scenarios.find((s) => s.name === NAME)
  const full = !old && plan.scenarios.length >= MAX_SCENARIOS
  const prepare = () => {
    if (!wet) return
    // Past stints are facts, not part of a scenario.
    const stints: Scenario['stints'] = Object.fromEntries(Object.entries(wet.stints).filter(([id]) => Number(id) >= base.stint))
    const id = Date.now().toString(36)
    edit((p) => (old ? editScenario(p, old.id, { stints }) : addScenario(p, { id, name: NAME, stints, save_pct: Math.round(savePct * 10) / 10 })))
  }
  return (
    <section data-testid="weather-plan" className="nmfs-panel flex flex-wrap items-start justify-between gap-x-6 gap-y-3 p-5">
      <div className="flex flex-col gap-1">
        <h2 className="mb-1 font-medium">Météo de la course</h2>
        {!rain && <p className="text-sm text-fg-2">Le jeu n’a pas encore donné la météo de la course.</p>}
        {rain?.periods.map((p) => (
          <p key={p.fromS}>
            Pluie probable à <span className="font-mono text-rain">{pct(p.chance)}</span>
            {p.fromS > 0 ? <> à partir de <span className="font-mono">{trackTime(tod(p.fromS))}</span></> : ' dès maintenant'}
            {p.toS < base.remainingS ? <>, jusqu’à <span className="font-mono">{trackTime(tod(p.toS))}</span></> : ', jusqu’à l’arrivée'}
          </p>
        ))}
        {rain?.periods.length === 0 && <p className="text-sm text-fg-2">Pas de pluie en vue, {pct(rain.highest)} de risque au plus : le plan suivi suffit.</p>}
        {wet?.switches.map((s) => (
          <p key={s.lap}>
            {s.wet ? 'Passe en pneus pluie' : 'Reviens aux slicks'} à la fin du tour <b className="font-mono">{s.lap}</b>, vers <span className="font-mono">{trackTime(tod(s.atS))}</span>
          </p>
        ))}
        {rain && rain.periods.length > 0 && <p className="text-xs text-fg-3">Heures de la piste. La météo du jeu change par grands morceaux : le ciel décide, ce plan te prépare.</p>}
      </div>
      {wet && wet.switches.length > 0 && (
        <div className="flex flex-col items-end gap-1">
          <Button disabled={full} onClick={prepare}>{old ? 'Refaire le plan pluie' : 'Préparer le plan pluie'}</Button>
          {full && <p className="text-xs text-fg-3">{MAX_SCENARIOS} scénarios au plus : supprimes-en un d’abord.</p>}
        </div>
      )}
    </section>
  )
}
