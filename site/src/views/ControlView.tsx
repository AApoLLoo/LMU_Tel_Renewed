// Race control: flags and caution phase, our penalties, LMU's stop estimate, weather and forecast.
import { planHidden, useDashboard } from '../dashboard/context'
import { calculateCautionPit } from '../engine/cautionPit'
import { cautionInputs, pitTimeSeconds, rainInputs } from '../engine/inputs'
import { calculateRainCall } from '../engine/rainCall'
import { trackLimits } from '../engine/trackLimits'
import { celsius, duration, fraction, kmh, percent, seconds, WAITING } from '../format'
import { useSampled } from '../live/useLive'
import type { ForecastNode, SessionKind } from '../protocol'
import { parsePlan } from '../strategy/plan'
import { Card } from '../ui/Card'
import { Stat } from '../ui/Stat'
import { CautionPitCard, RainCallCard } from './strategy/AlertCards'

// LMU game phases (rF2 mGamePhase).
const PHASE: Record<number, string> = {
  0: 'Avant la session', 1: 'Tours de reconnaissance', 2: 'Grille', 3: 'Tour de formation', 4: 'Départ imminent',
  5: 'Drapeau vert', 6: 'Neutralisation (FCY)', 7: 'Session arrêtée', 8: 'Session terminée', 9: 'Pause',
}
// LMU yellow flag states (rF2 mYellowFlagState).
const YELLOW: Record<number, string> = {
  1: 'Neutralisation annoncée', 2: 'Stands fermés', 3: 'Stands ouverts au tour du leader', 4: 'Stands ouverts',
  5: 'Dernier tour de neutralisation', 6: 'Reprise', 7: 'Course arrêtée',
}
// shortcut: rF2's 11 sky types, assumed for LMU's forecast `sky`; check against a real forecast, unknown values show their number
const SKY = ['Dégagé', 'Peu nuageux', 'Partiellement nuageux', 'Très nuageux', 'Couvert', 'Nuageux, bruine', 'Nuageux, pluie fine', 'Couvert, pluie fine', 'Couvert, pluie', 'Couvert, forte pluie', 'Orage']

/** The game's eighths of a turn, from the north. */
const WIND = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest']
const CONTACTS_SHOWN = 12

const forecastOf = (kind: SessionKind, f: { practice: ForecastNode[]; qualify: ForecastNode[]; race: ForecastNode[] }) =>
  kind === 'race' ? f.race : kind === 'qualify' ? f.qualify : f.practice

export default function ControlView() {
  const dashboard = useDashboard()
  const { store, members } = dashboard
  const state = useSampled(store)
  const session = state.field?.session ?? null
  const me = state.field?.vehicles.find((v) => v.is_player)
  const plan = parsePlan(state.strategy.plan)
  // Weighed against the plan: a visit has none.
  const caution = planHidden(dashboard) ? null : cautionInputs(state, plan, { members })
  const cautionCall = caution ? calculateCautionPit(caution) : undefined
  const rain = rainInputs(state)
  const rainCall = rain ? calculateRainCall(rain) : undefined
  const nodes = session && state.env?.forecast ? forecastOf(session.kind, state.env.forecast) : []
  const yellow = session ? YELLOW[session.yellow_flag_state] : undefined
  const blue = state.field?.vehicles.filter((v) => v.blue_flag && !v.is_player).map((v) => v.driver) ?? []
  const contacts = state.env?.contacts ?? []
  const tl = trackLimits(state.car?.track_limits_steps, session?.track_limits_steps_per_point, session?.track_limits_steps_per_penalty)

  return (
    <div className="enter grid items-start gap-4 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        <Card title="Drapeaux" variant={yellow || me?.blue_flag ? 'alert' : 'default'}>
          {session ? (
            <>
              <div className="text-2xl font-bold italic text-fg-1">{PHASE[session.game_phase] ?? `Phase ${session.game_phase}`}</div>
              {yellow && <div className="mt-1 text-lg font-bold text-flag">{yellow}</div>}
              {me?.blue_flag && <div className="mt-1 text-lg font-bold text-rain">Drapeau bleu pour notre voiture</div>}
              {blue.length > 0 && <p className="mt-1 text-sm text-fg-2">Drapeau bleu : {blue.join(', ')}</p>}
              <div className="mt-3 flex gap-2">
                {session.sector_flags.map((f, i) => (
                  <span key={i} className={`flex-1 rounded px-2 py-1 text-center text-sm font-bold ${f > 0 ? 'bg-flag text-ink-bg' : 'bg-ink-raised text-fg-2'}`}>
                    S{i + 1} {f > 0 ? 'jaune' : 'libre'}
                  </span>
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm text-fg-2">en attente des données de session</p>
          )}
        </Card>
        {cautionCall && <CautionPitCard call={cautionCall} />}
        <div className="grid items-start grid-cols-2 gap-4">
          <Card title="Pénalités">
            <div className="grid gap-3">
              <Stat label="Nombre" value={me ? String(me.penalties) : WAITING} tone={me && me.penalties > 0 ? 'text-neg' : 'text-fg-1'} />
              <Stat label="Temps à purger" value={seconds(state.env?.penalty_time_s)} />
              {tl && <Stat label="Limites de piste" value={`${tl.points} / ${tl.threshold}`} tone={tl.level === 'none' ? 'text-fg-1' : tl.level === 'warn' ? 'text-flag' : 'text-neg'} />}
            </div>
          </Card>
          <Card title="Estimation d'arrêt" data-testid="pit-estimate">
            <Stat label="Durée selon LMU" value={seconds(pitTimeSeconds(state.env))} />
          </Card>
        </div>
        <Card title="Contacts" data-testid="contacts">
          {contacts.length ? (
            <ul className="grid gap-1 text-sm">
              {contacts.slice(0, CONTACTS_SHOWN).map((c, i) => (
                <li key={i} className="flex gap-3"><span className="w-20 shrink-0 font-mono text-fg-3">{duration(c.at_s)}</span><span>{c.driver} et {c.with === 'Immovable' ? 'un mur' : c.with}</span></li>
              ))}
            </ul>
          ) : <p className="text-sm text-fg-2">Aucun contact signalé par le jeu.</p>}
        </Card>
      </div>

      <div className="flex flex-col gap-4">
        {rainCall && <RainCallCard call={rainCall} />}
        <Card title="Météo">
          {session ? (
            <div className="grid grid-cols-3 gap-x-4 gap-y-3">
              <Stat label="Pluie" value={fraction(session.raining)} />
              <Stat label="Piste mouillée" value={fraction(session.wetness_avg)} />
              <Stat label="Nuages" value={fraction(session.cloud_coverage)} />
              <Stat label="Air" value={celsius(session.ambient_c)} />
              <Stat label="Piste" value={celsius(session.track_c)} />
              <Stat label="Vent" value={session.wind ? kmh(Math.hypot(session.wind.x, session.wind.z) * 3.6) : WAITING} />
              <Stat label="Adhérence" value={session.grip_level == null ? WAITING : `niveau ${session.grip_level}`} />
              <Stat label="Mouillé min / max" value={session.wetness_min === null ? WAITING : `${fraction(session.wetness_min)} / ${fraction(session.wetness_max)}`} />
            </div>
          ) : (
            <p className="text-sm text-fg-2">en attente des données de session</p>
          )}
        </Card>
        <Card title="Prévisions de la session" data-testid="forecast">
          {nodes.length ? (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {nodes.map((n, i) => (
                <li key={i} className="rounded-[9px] bg-ink-raised p-3 text-sm">
                  <div className="text-xs text-fg-3">
                    {session?.end_s ? `à ${duration(n.start_fraction * session.end_s)}` : `à ${Math.round(n.start_fraction * 100)} %`}
                  </div>
                  <div className="font-bold text-fg-1">{n.sky === null ? WAITING : (SKY[n.sky] ?? `ciel ${n.sky}`)}</div>
                  <div className="flex justify-between font-mono">
                    <span className="text-rain">{n.rain_chance === null ? WAITING : `${Math.round(n.rain_chance)} %`}</span>
                    <span className="text-fg-1">{celsius(n.temp_c)}</span>
                  </div>
                  <div className="text-xs text-fg-3">humidité {percent(n.humidity)} · vent {kmh(n.wind_kmh)}{n.wind_direction != null && WIND[n.wind_direction] ? `, ${WIND[n.wind_direction]}` : ''}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-fg-2">en attente des prévisions de LMU</p>
          )}
        </Card>
      </div>
    </div>
  )
}
