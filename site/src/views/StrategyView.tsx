// Strategy: stint plan, alerts and race settings, on the team's shared plan.
import { useEffect, useEffectEvent, useState } from 'react'
import { useDashboard } from '../dashboard/context'
import { calculateCautionPit } from '../engine/cautionPit'
import { calculateDriveTime } from '../engine/driveTime'
import { cautionInputs, driveInputs, nextStopFuel, pitTimeSeconds, raceSettings, rainInputs, strategyInputs } from '../engine/inputs'
import { calculateRainCall } from '../engine/rainCall'
import { PIT_LANE_LOSS } from '../engine/constants'
import { calculateStrategy } from '../engine/strategyEngine'
import { tyresUsed } from '../engine/pitStop'
import { driverSectors } from '../engine/sectors'
import { trackLimits } from '../engine/trackLimits'
import { pitLaneLoss } from '../engine/pitLane'
import { tyreShortfall, tyreWear, wearFromLaps } from '../engine/tyreWear'
import { driverPace } from '../engine/driverPace'
import { splitTyreStints } from '../engine/tyreDeg'
import { liters, seconds, WAITING } from '../format'
import { useSampled } from '../live/useLive'
import { useNow } from '../useNow'
import { setStint } from '../strategy/plan'
import { useStrategy } from '../strategy/useStrategy'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Kbd } from '../ui/Kbd'
import { Stat } from '../ui/Stat'
import { CautionPitCard, DriverPaceCard, DriveTimeCard, OneStopLessCard, PitExitCard, RainCallCard, SectorsCard, TrackLimitsCard, TyreDegCard, TyreWearCard } from './strategy/AlertCards'
import { FuelCalculator } from './strategy/FuelCalculator'
import { RaceSettings } from './strategy/RaceSettings'
import { StintTable } from './strategy/StintTable'

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)

export default function StrategyView() {
  const { store, members, editStrategy } = useDashboard()
  const state = useSampled(store)
  const now = useNow(30_000)
  const { plan, edit, undo, canUndo } = useStrategy(store, editStrategy)
  const [selected, setSelected] = useState<number | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const teamInfo = { members }

  const input = strategyInputs(state, plan, teamInfo)
  const data = input ? calculateStrategy(input) : null
  const drive = calculateDriveTime(driveInputs(state, plan, teamInfo))
  const drivers = driveInputs(state, plan, teamInfo).drivers

  // Shortcuts on the selected stint; Ctrl+Z undoes this screen's last change.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (typing(e.target)) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      undo()
      return
    }
    const s = data?.stints.find((x) => x.id === selected)
    if (!s || s.isDone) return
    const patch =
      e.key === 'ArrowUp' ? { laps: Math.min(100, (s.lapsCount || 1) + 1) }
        : e.key === 'ArrowDown' ? { laps: Math.max(1, (s.lapsCount || 1) - 1) }
          : e.key === '8' ? { fuel_energy_ratio: 0.8 }
            : e.key === '0' ? { fuel_energy_ratio: 1.0 }
              : e.key === '2' ? { fuel_energy_ratio: 1.2 }
                : null
    if (!patch) return
    e.preventDefault()
    edit((p) => setStint(p, s.id, patch))
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const settings = settingsOpen && <RaceSettings plan={plan} {...raceSettings(state, plan)} drivers={drivers} edit={edit} onClose={() => setSettingsOpen(false)} />
  const settingsButton = <Button onClick={() => setSettingsOpen(true)}>Réglages de course</Button>

  if (!data || !input) {
    return (
      <div className="flex flex-col gap-3">
        <Card title="Stratégie">
          <p className="mb-3 text-sm text-slate-300">en attente des données du bridge : le plan se calcule dès qu'une voiture roule.</p>
          {settingsButton}
        </Card>
        {settings}
      </div>
    )
  }

  const firstLap = state.averages.lap_time !== null
  const race = input.sessionMode === 'RACE'
  const next = data.stints.find((s) => s.isNext)
  const showEnergy = data.activeVECons > 0
  const caution = cautionInputs(state, plan, teamInfo)
  const cautionCall = caution ? calculateCautionPit(caution) : undefined
  const rain = rainInputs(state)
  const rainCall = rain ? calculateRainCall(rain) : undefined
  const tyres = splitTyreStints(state.laps, state.car?.tyres.compound[0] ?? null)
  const session = state.field?.session
  const tl = trackLimits(state.car?.track_limits_steps, session?.track_limits_steps_per_point, session?.track_limits_steps_per_penalty)
  const tyresAvailable = state.env?.tyres_available ?? null
  const tyresPlanned = tyresUsed(data.stints)
  const lane = pitLaneLoss(state.laps, state.averages.lap_time)
  const wear = tyreWear(wearFromLaps(state.laps))
  const remaining = state.field?.session.remaining_s ?? null
  const finish = remaining !== null
    ? new Date(now + remaining * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : WAITING

  return (
    <div className="flex flex-col gap-3">
      {/* Race timeline: one segment per stint, in its driver's colour. */}
      <div className="rounded-[14px] border border-line bg-ink-card p-3">
        <div className="flex h-2 overflow-hidden rounded-full bg-slate-800">
          {data.stints.filter((s) => !s.isDone).map((s) => (
            <div key={s.id} style={{ width: `${(s.lapsCount / Math.max(1, data.totalLaps - input.currentLap)) * 100}%`, backgroundColor: s.driver.color }} className={`h-full border-r border-black/50 ${s.isCurrent ? 'brightness-125' : 'opacity-80'}`} />
          ))}
        </div>
        <div className="mt-2 flex justify-between text-xs font-bold text-slate-300">
          <span>Maintenant</span>
          <span>Arrivée ≈ {finish}</span>
        </div>
        <p className="mt-1 text-xs text-slate-400">Un segment par relais restant, à la couleur de son pilote ; l'arrivée est l'heure estimée de fin de course.</p>
      </div>

      <div className="flex flex-col gap-3 xl:flex-row">
        <div data-testid="alerts" className="flex flex-col gap-3 overflow-y-auto xl:max-h-[calc(100vh-16rem)] xl:w-80 xl:shrink-0">
          {cautionCall && <CautionPitCard call={cautionCall} />}
          <TrackLimitsCard tl={tl} />
          {firstLap && race && data.pitPrediction && <PitExitCard p={data.pitPrediction} />}
          {firstLap && data.fuelSaving && <OneStopLessCard s={data.fuelSaving} />}
          {rainCall && <RainCallCard call={rainCall} />}
          <Card className="shrink-0" title="Prochain arrêt" data-testid="next-stop">
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Carburant à ajouter" value={next ? `+${liters(nextStopFuel(plan, state.car, next, data.activeFuelCons, input.currentLap))}` : WAITING} tone="text-sky-300" />
              <Stat label="Temps d'arrêt" value={seconds(pitTimeSeconds(state.env))} tone="text-amber-300" />
              <Stat label="Temps calculé" value={seconds(next?.stopS)} tone="text-amber-300" />
              <Stat label={lane === null ? 'Voie des stands (défaut)' : 'Voie des stands (mesurée)'} value={seconds(lane ?? PIT_LANE_LOSS)} />
              {showEnergy && <Stat label="Énergie du relais" value={next?.virtualEnergy ?? WAITING} tone="text-cyan-300" />}
              {next && <Stat label="Pilote" value={next.driverId || WAITING} />}
            </div>
          </Card>
          <DriveTimeCard rows={drive.rows} minAtRisk={drive.minAtRisk} maxSeconds={plan.race.drive_max_s} />
          <TyreDegCard stints={tyres} />
          <TyreWearCard wear={wear} shortfall={tyreShortfall(wear?.lapsLeft ?? null, data.stints, input.currentLap)} />
          <SectorsCard rows={driverSectors(state.laps)} />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold uppercase tracking-widest text-white">Plan des relais</h2>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-slate-300">
                  {firstLap ? `${data.totalLaps} tours estimés · ${data.pitStopsRemaining} arrêts` : 'Tours estimés : en attente du 1er tour'}
                </span>
                {tyresAvailable !== null && (
                  <span data-testid="tyre-count" title={`Pneus changés par le plan (relais passés et prévus) / pneus autorisés${data.complete ? '' : ' ; le plan s’arrête avant l’arrivée : au moins ce nombre'}`}
                    className={`text-sm font-bold ${tyresPlanned > tyresAvailable ? 'text-red-300' : 'text-slate-200'}`}>
                    Pneus : {data.complete ? '' : '≥ '}{tyresPlanned} / {tyresAvailable}
                  </span>
                )}
                <Button variant="ghost" disabled={!canUndo} onClick={undo}>Annuler</Button>
                {settingsButton}
              </div>
            </div>
            <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
              <span>Relais sélectionné :</span>
              <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> tours</span>
              {showEnergy && <span><Kbd>8</Kbd> <Kbd>0</Kbd> <Kbd>2</Kbd> ratio 80 / 100 / 120 %</span>}
              <span><Kbd>Ctrl</Kbd> + <Kbd>Z</Kbd> annuler</span>
            </p>
            <StintTable stints={data.stints} drivers={drivers} showEnergy={showEnergy} selected={selected} onSelect={setSelected} edit={edit} />
          </Card>
          <FuelCalculator state={state} plan={plan} />
          <DriverPaceCard rows={driverPace(state.laps)} />
        </div>
      </div>
      {settings}
    </div>
  )
}
