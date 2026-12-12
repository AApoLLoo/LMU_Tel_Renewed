// Race control: flags and caution phase, our penalties, LMU's stop estimate, weather and forecast.
import { useDashboard } from '../dashboard/context'
import { calculateCautionPit } from '../engine/cautionPit'
import { cautionInputs, pitTimeSeconds, rainInputs } from '../engine/inputs'
import { calculateRainCall } from '../engine/rainCall'
import { trackLimits } from '../engine/trackLimits'
import { celsius, duration, fraction, seconds, WAITING } from '../format'
import { useSampled } from '../live/useLive'
import type { ForecastNode, SessionKind } from '../protocol'
import { parsePlan } from '../strategy/plan'
import { Card } from '../ui/Card'
import { Stat } from '../ui/Stat'
import { CautionPitCard, RainCallCard } from './strategy/AlertCards'

// LMU game phases (rF2 mGamePhase).
const PHASE: Record<number, string> = {
  0: 'Avant la session', 1: 'Tours de reconnaissance', 2: 'Grille', 3: 'Tour de formation', 4: 'Départ imminent',
  5: 'Drapeau vert', 6: 'Full course yellow', 7: 'Session arrêtée', 8: 'Session terminée', 9: 'Pause',
}
// LMU yellow flag states (rF2 mYellowFlagState).
const YELLOW: Record<number, string> = {
  1: 'Neutralisation annoncée', 2: 'Stands fermés', 3: 'Stands ouverts au tour du leader', 4: 'Stands ouverts',
  5: 'Dernier tour de neutralisation', 6: 'Reprise', 7: 'Course arrêtée',
}
// shortcut: rF2's 11 sky types, assumed for LMU's forecast `sky`; check against a real forecast, unknown values show their number
const SKY = ['Dégagé', 'Peu nuageux', 'Partiellement nuageux', 'Très nuageux', 'Couvert', 'Nuageux, bruine', 'Nuageux, pluie fine', 'Couvert, pluie fine', 'Couvert, pluie', 'Couvert, forte pluie', 'Orage']

const forecastOf = (kind: SessionKind, f: { practice: ForecastNode[]; qualify: ForecastNode[]; race: ForecastNode[] }) =>
  kind === 'race' ? f.race : kind === 'qualify' ? f.qualify : f.practice

export default function RaceControlView() {
  const { store, members } = useDashboard()
  const state = useSampled(store)
  const session = state.field?.session ?? null
  const me = state.field?.vehicles.find((v) => v.is_player)
  const plan = parsePlan(state.strategy.plan)
  const caution = cautionInputs(state, plan, { members })
  const cautionCall = caution ? calculateCautionPit(caution) : undefined
  const rain = rainInputs(state)
  const rainCall = rain ? calculateRainCall(rain) : undefined
  const nodes = session && state.env?.forecast ? forecastOf(session.kind, state.env.forecast) : []
  const yellow = session ? YELLOW[session.yellow_flag_state] : undefined
  const tl = trackLimits(state.car?.track_limits_steps, session?.track_limits_steps_per_point, session?.track_limits_steps_per_penalty)

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <div className="flex flex-col gap-3">
        <Card title="Drapeaux" variant={yellow ? 'alert' : 'default'}>
          {session ? (
            <>
              <div className="text-2xl font-bold italic text-white">{PHASE[session.game_phase] ?? `Phase ${session.game_phase}`}</div>
              {yellow && <div className="mt-1 text-lg font-bold text-amber-300">{yellow}</div>}
              <div className="mt-3 flex gap-2">
                {session.sector_flags.map((f, i) => (
                  <span key={i} className={`flex-1 rounded px-2 py-1 text-center text-sm font-bold ${f > 0 ? 'bg-yellow-400 text-black' : 'bg-slate-800 text-slate-200'}`}>
                    S{i + 1} {f > 0 ? 'jaune' : 'libre'}
                  </span>
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-300">en attente des données de session</p>
          )}
        </Card>
        {cautionCall && <CautionPitCard call={cautionCall} />}
        <div className="grid grid-cols-2 gap-3">
          <Card title="Pénalités">
            <div className="grid gap-2">
              <Stat label="Nombre" value={me ? String(me.penalties) : WAITING} tone={me && me.penalties > 0 ? 'text-red-300' : 'text-white'} />
              <Stat label="Temps à purger" value={seconds(state.env?.penalty_time_s)} />
              {tl && <Stat label="Limites de piste" value={`${tl.points} / ${tl.threshold}`} tone={tl.level === 'none' ? 'text-white' : tl.level === 'warn' ? 'text-amber-300' : 'text-red-300'} />}
            </div>
          </Card>
          <Card title="Estimation d'arrêt" data-testid="pit-estimate">
            <Stat label="Durée selon LMU" value={seconds(pitTimeSeconds(state.env))} tone="text-amber-300" />
          </Card>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        {rainCall && <RainCallCard call={rainCall} />}
        <Card title="Météo">
          {session ? (
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Pluie" value={fraction(session.raining)} tone="text-sky-300" />
              <Stat label="Piste mouillée" value={fraction(session.wetness_avg)} tone="text-sky-300" />
              <Stat label="Nuages" value={fraction(session.cloud_coverage)} />
              <Stat label="Air" value={celsius(session.ambient_c)} />
              <Stat label="Piste" value={celsius(session.track_c)} />
              <Stat label="Mouillé min / max" value={session.wetness_min === null ? WAITING : `${fraction(session.wetness_min)} / ${fraction(session.wetness_max)}`} />
            </div>
          ) : (
            <p className="text-sm text-slate-300">en attente des données de session</p>
          )}
        </Card>
        <Card title="Prévisions de la session" data-testid="forecast">
          {nodes.length ? (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {nodes.map((n, i) => (
                <li key={i} className="rounded border border-white/10 bg-slate-900/60 p-2 text-sm">
                  <div className="text-xs text-slate-400">
                    {session?.end_s ? `à ${duration(n.start_fraction * session.end_s)}` : `à ${Math.round(n.start_fraction * 100)} %`}
                  </div>
                  <div className="font-bold text-white">{n.sky === null ? WAITING : (SKY[n.sky] ?? `ciel ${n.sky}`)}</div>
                  <div className="flex justify-between font-mono">
                    <span className="text-sky-300">{n.rain_chance === null ? WAITING : `${Math.round(n.rain_chance)} %`}</span>
                    <span className="text-slate-200">{celsius(n.temp_c)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-300">en attente des prévisions de LMU</p>
          )}
        </Card>
      </div>
    </div>
  )
}
