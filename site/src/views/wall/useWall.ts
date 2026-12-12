// The pit wall's one call into the engines: every block reads from what this returns.
import { isStale } from '../../dashboard/indicator'
import { useDashboard } from '../../dashboard/context'
import { calculateCautionPit, type CautionPitCall } from '../../engine/cautionPit'
import { calculateDriveTime, type DriveTimeRow } from '../../engine/driveTime'
import { cautionInputs, driveInputs, rainInputs, strategyInputs } from '../../engine/inputs'
import { calculateRainCall, type RainCall } from '../../engine/rainCall'
import { calculateStrategy, type Stint, type StrategyData, type StrategyInput } from '../../engine/strategyEngine'
import { clockAtLap, intoLapSeconds, stintBounds } from '../../engine/stintTimes'
import { trackLimits } from '../../engine/trackLimits'
import { tyreShortfall, tyreWear, wearFromLaps } from '../../engine/tyreWear'
import { useRaceHistory, type RaceHistory } from '../../live/history'
import type { LiveState } from '../../live/store'
import { useSampled } from '../../live/useLive'
import type { RacePlan } from '../../strategy/plan'
import { useStrategy } from '../../strategy/useStrategy'
import { useNow } from '../../useNow'

export interface WallData {
  state: LiveState
  plan: RacePlan
  edit: ReturnType<typeof useStrategy>['edit']
  undo: () => void
  data: StrategyData
  input: StrategyInput
  current: Stint | undefined
  next: Stint | undefined
  history: RaceHistory
  driverColor: (user: string) => string
  /** Lap boundaries of a stint, (from, to]: the laps actually run for past and current stints, the plan's for the rest. */
  span: (s: Stint) => { from: number; to: number }
  /** Wall-clock time (ms) the stint's driver took or takes the car; null while the pace is unknown. */
  changeAt: (s: Stint) => number | null
  now: number
  /** No data from the bridge for more than STALE_MS: the figures on screen are frozen. */
  stale: boolean
  drive: DriveTimeRow[]
  cautionCall: CautionPitCall | undefined
  rainCall: RainCall | undefined
  trackLimits: ReturnType<typeof trackLimits>
  /** Laps the plan asks of the current tyres beyond what they have left. */
  tyreShortfall: number | null
}

export function useWall(): WallData | null {
  const { store, members, editStrategy } = useDashboard()
  const state = useSampled(store)
  const { plan, edit, undo } = useStrategy(store, editStrategy)
  const history = useRaceHistory(store)
  const now = useNow(500)
  const team = { members }
  const input = strategyInputs(state, plan, team)
  if (!input) return null
  const data = calculateStrategy(input)
  const caution = cautionInputs(state, plan, team)
  const rain = rainInputs(state)
  const session = state.field?.session
  const wear = tyreWear(wearFromLaps(state.laps))
  return {
    state, plan, edit, undo, data, input, history, now,
    current: data.stints.find((s) => s.isCurrent),
    next: data.stints.find((s) => s.isNext),
    span: (s) => stintBounds(s, state.stints),
    changeAt: (s) => clockAtLap({
      lap: stintBounds(s, state.stints).from, currentLap: input.currentLap, laps: state.laps, lapTime: data.activeLapTime, now,
      intoLapS: intoLapSeconds(state.car?.lap_distance_m, session?.track_length_m, data.activeLapTime),
    }),
    driverColor: (user) => input.drivers.find((d) => d.user === user)?.color ?? '#7a8296',
    stale: isStale(state.lastDataAt, now),
    drive: calculateDriveTime(driveInputs(state, plan, team)).rows,
    cautionCall: caution ? calculateCautionPit(caution) : undefined,
    rainCall: rain ? calculateRainCall(rain) : undefined,
    trackLimits: trackLimits(state.car?.track_limits_steps, session?.track_limits_steps_per_point, session?.track_limits_steps_per_penalty),
    tyreShortfall: tyreShortfall(wear?.lapsLeft ?? null, data.stints, input.currentLap),
  }
}
