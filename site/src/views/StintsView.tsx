// Relais: the team's full stint plan, race settings, fuel calculator and drive time.
import { useState } from 'react'
import { useDashboard } from '../dashboard/context'
import { calculateDriveTime } from '../engine/driveTime'
import { driveInputs, raceSettings, strategyInputs } from '../engine/inputs'
import { tyresUsed } from '../engine/pitStop'
import { clockAtLap, hhmm, intoLapSeconds, stintBounds } from '../engine/stintTimes'
import { reviewStints } from '../engine/stintReview'
import { calculateStrategy, type Stint } from '../engine/strategyEngine'
import { useSampled } from '../live/useLive'
import { useStintShortcuts } from '../strategy/useStintShortcuts'
import { useStrategy } from '../strategy/useStrategy'
import { useNow } from '../useNow'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Kbd } from '../ui/Kbd'
import { DriveTimeCard } from './strategy/AlertCards'
import { FuelCalculator } from './strategy/FuelCalculator'
import { RaceSettings } from './strategy/RaceSettings'
import { StintReview } from './strategy/StintReview'
import { StintTable } from './strategy/StintTable'

export default function StintsView() {
  const { store, members, editStrategy } = useDashboard()
  const state = useSampled(store)
  const { plan, edit, undo, canUndo } = useStrategy(store, editStrategy)
  const [selected, setSelected] = useState<number | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const teamInfo = { members }
  const now = useNow(30_000)

  const input = strategyInputs(state, plan, teamInfo)
  const data = input ? calculateStrategy(input) : null
  const drive = calculateDriveTime(driveInputs(state, plan, teamInfo))
  const drivers = driveInputs(state, plan, teamInfo).drivers
  useStintShortcuts({ stints: data?.stints, selected, edit, undo })

  const settings = settingsOpen && <RaceSettings plan={plan} {...raceSettings(state, plan)} drivers={drivers} edit={edit} onClose={() => setSettingsOpen(false)} />
  const settingsButton = <Button onClick={() => setSettingsOpen(true)}>Réglages de course</Button>

  if (!data || !input) {
    return (
      <div className="flex flex-col gap-4">
        <Card title="Relais">
          <p className="mb-3 text-fg-2">En attente des données du bridge : le plan se calcule dès qu'une voiture roule.</p>
          {settingsButton}
        </Card>
        {settings}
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
    <div className="flex flex-col gap-4 xl:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <Card>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">Plan des relais</h2>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-fg-2">
                {firstLap ? `${data.totalLaps} tours estimés · ${data.pitStopsRemaining} arrêts` : 'Tours estimés : en attente du 1er tour'}
              </span>
              {tyresAvailable !== null && (
                <span data-testid="tyre-count" title={`Pneus changés par le plan (relais passés et prévus) / pneus autorisés${data.complete ? '' : ' ; le plan s’arrête avant l’arrivée : au moins ce nombre'}`}
                  className={`font-mono ${tyresPlanned > tyresAvailable ? 'text-neg' : 'text-fg-1'}`}>
                  Pneus : {data.complete ? '' : '≥ '}{tyresPlanned} / {tyresAvailable}
                </span>
              )}
              <Button variant="ghost" disabled={!canUndo} onClick={undo}>Annuler</Button>
              {settingsButton}
            </div>
          </div>
          <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
            <span>Relais sélectionné :</span>
            <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> tours</span>
            <span><Kbd>Ctrl</Kbd> + <Kbd>Z</Kbd> annuler</span>
          </p>
          <StintTable stints={data.stints} drivers={drivers} showEnergy={showEnergy} selected={selected} onSelect={setSelected} edit={edit} changeAt={changeAt} />
        </Card>
        <StintReview reviews={reviewStints({ runs: state.stints, laps: state.laps, plan, session: state.session?.session_id ?? null, currentIndex: input.currentStint })} />
        <FuelCalculator state={state} plan={plan} />
      </div>
      <div className="flex flex-col gap-4 xl:w-80 xl:shrink-0">
        <DriveTimeCard rows={drive.rows} minAtRisk={drive.minAtRisk} maxSeconds={plan.race.drive_max_s} />
      </div>
      {settings}
    </div>
  )
}
