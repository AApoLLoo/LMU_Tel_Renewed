// Stratégie: scenarios side by side, then the followed plan in detail, its review, the fuel calculator and drive time.
// Without a car on track the race is prepared from the settings.
import { useState } from 'react'
import { useDashboard } from '../dashboard/context'
import { calculateDriveTime } from '../engine/driveTime'
import { driveInputs, raceSettings, strategyInputs } from '../engine/inputs'
import { tyresUsed } from '../engine/pitStop'
import { clockAtLap, hhmm, intoLapSeconds, stintBounds } from '../engine/stintTimes'
import { reviewStints } from '../engine/stintReview'
import { otherTrack, scenarioBase } from '../engine/scenario'
import { calculateStrategy, type Stint } from '../engine/strategyEngine'
import { raceRain } from '../engine/weather'
import { useSampled } from '../live/useLive'
import { loadStrategy, parsePlan } from '../strategy/plan'
import { useStrategy } from '../strategy/useStrategy'
import { useNow } from '../useNow'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Kbd } from '../ui/Kbd'
import { DriveTimeCard } from './strategy/AlertCards'
import { Availability } from './strategy/Availability'
import { Scenarios } from './strategy/Scenarios'
import { useSharedWall } from './wall/WallContext'
import { FuelCalculator } from './strategy/FuelCalculator'
import { RaceSettings } from './strategy/RaceSettings'
import { SavedStrategies } from './strategy/SavedStrategies'
import { SealCard } from './strategy/SealCard'
import { StintReview } from './strategy/StintReview'
import { StintTable } from './strategy/StintTable'
import { Weather } from './strategy/Weather'

export default function StintsView() {
  const { store, members, me, editStrategy, saved, seals } = useDashboard()
  const state = useSampled(store)
  const { plan, edit, undo, canUndo } = useStrategy(store, editStrategy)
  const { selected, select } = useSharedWall()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [savedOpen, setSavedOpen] = useState(false)
  const [awayOpen, setAwayOpen] = useState(false)
  const teamInfo = { members }
  const now = useNow(30_000)

  const input = strategyInputs(state, plan, teamInfo)
  const data = input ? calculateStrategy(input) : null
  const drive = calculateDriveTime(driveInputs(state, plan, teamInfo))
  const drivers = driveInputs(state, plan, teamInfo).drivers
  const base = scenarioBase(state, plan, teamInfo)
  const session = state.field?.session
  const tod = (s: number) => (base.live && session?.time_of_day_s != null ? session.time_of_day_s + s * (state.env?.time_scale || 1) : plan.race.start_tod_s + s)

  const race = raceSettings(state, plan)
  const settings = <>
    {settingsOpen && <RaceSettings plan={plan} {...race} drivers={drivers} edit={edit} onClose={() => setSettingsOpen(false)} />}
    {awayOpen && <Availability plan={plan} drivers={drivers} me={me} live={base.live} edit={edit} onClose={() => setAwayOpen(false)} />}
  </>
  // The settings in use, the game's included: they are what is on screen.
  const mine = saved && savedOpen && (
    <SavedStrategies source={saved} live={base.live} current={{ track: session?.track || plan.measured?.track || null, plan: { ...plan, race: race.values } }}
      onLoad={(kept) => edit((p) => loadStrategy(p, parsePlan(kept), base.live ? base.stint : null, members))} onClose={() => setSavedOpen(false)} />
  )
  const elsewhere = plan.measured && otherTrack(state, plan.measured)
  const scenarios = <>
    {plan.measured && !base.live && (
      <div data-testid="measured" className="nmfs-panel flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2 pl-5 pr-2">
        <p>
          Mesuré à l'entraînement : {plan.measured.track}, {plan.measured.laps} tours
          {elsewhere && <span className="block text-sm text-flag">Pas utilisé ici : la séance est sur {elsewhere}.</span>}
        </p>
        <Button variant="ghost" onClick={() => edit((p) => ({ ...p, measured: null }))}>Oublier</Button>
      </div>
    )}
    <Scenarios base={base} plan={plan} edit={edit} undo={undo} selected={selected} onSelect={select} tod={tod}
      actions={<>
        <Button variant="ghost" disabled={!canUndo} onClick={undo}>Annuler</Button>
        {saved && <Button onClick={() => setSavedOpen(true)}>Mes stratégies</Button>}
        <Button onClick={() => setAwayOpen(true)}>Disponibilités</Button>
        <Button onClick={() => setSettingsOpen(true)}>Réglages de course</Button>
      </>} />
    <Weather base={base} rain={raceRain(state, plan)} plan={plan} edit={edit} tod={tod} />
  </>

  if (!data || !input) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-fg-2">En attente des données du bridge : le plan part des réglages de course, puis des mesures dès qu'une voiture roule.</p>
        {scenarios}
        {settings}
        {mine}
      </div>
    )
  }

  const firstLap = state.averages.lap_time !== null
  const changeAt = (s: Stint) => hhmm(clockAtLap({
    lap: stintBounds(s, state.stints).from, currentLap: input.currentLap, laps: state.laps, lapTime: data.activeLapTime, now,
    intoLapS: intoLapSeconds(state.car?.lap_distance_m, state.field?.session.track_length_m, data.activeLapTime),
  }))
  const showEnergy = data.activeVECons > 0
  const tyresAvailable = state.env?.tyres_available ?? null
  const tyresPlanned = tyresUsed(data.stints)

  return (
    <div className="enter flex flex-col gap-4">
    {scenarios}
    <div className="flex flex-col gap-4 xl:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <Card>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">Plan suivi, relais par relais</h2>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-fg-2">
                {firstLap ? `${data.totalLaps} tours à l'arrivée, à ton rythme et arrêts compris · ${data.pitStopsRemaining} arrêts` : 'Tours estimés : en attente du 1er tour'}
              </span>
              {tyresAvailable !== null && (
                <span data-testid="tyre-count" title={`Pneus changés par le plan (relais passés et prévus) / pneus autorisés${data.complete ? '' : ' ; le plan s’arrête avant l’arrivée : au moins ce nombre'}`}
                  className={`font-mono ${tyresPlanned > tyresAvailable ? 'text-neg' : 'text-fg-1'}`}>
                  Pneus : {data.complete ? '' : '≥ '}{tyresPlanned} / {tyresAvailable}
                </span>
              )}
            </div>
          </div>
          <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
            <span>Relais sélectionné :</span>
            <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> tours</span>
            <span><Kbd>Ctrl</Kbd> + <Kbd>Z</Kbd> annuler</span>
          </p>
          <StintTable stints={data.stints} drivers={drivers} showEnergy={showEnergy} selected={selected} onSelect={select} edit={edit} changeAt={changeAt} />
        </Card>
        <StintReview reviews={reviewStints({ runs: state.stints, laps: state.laps, plan, session: state.session?.session_id ?? null, currentIndex: input.currentStint })} />
        <FuelCalculator state={state} plan={plan} />
      </div>
      <div className="flex flex-col gap-4 xl:w-80 xl:shrink-0">
        {seals && session?.kind === 'race' && state.session && <SealCard source={seals} session={state.session.session_id} input={input} />}
        <DriveTimeCard rows={drive.rows} minAtRisk={drive.minAtRisk} maxSeconds={plan.race.drive_max_s} />
      </div>
    </div>
    {settings}
    {mine}
    </div>
  )
}
