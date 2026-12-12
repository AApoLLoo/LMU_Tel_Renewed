// The pit wall's one call into the engines: every block reads from what this returns.
import { useDashboard } from '../../dashboard/context'
import { strategyInputs } from '../../engine/inputs'
import { calculateStrategy, type Stint, type StrategyData, type StrategyInput } from '../../engine/strategyEngine'
import { useRaceHistory, type RaceHistory } from '../../live/history'
import type { LiveState } from '../../live/store'
import { useSampled } from '../../live/useLive'
import type { RacePlan } from '../../strategy/plan'
import { useStrategy } from '../../strategy/useStrategy'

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
}

export function useWall(): WallData | null {
  const { store, members, editStrategy } = useDashboard()
  const state = useSampled(store)
  const { plan, edit, undo } = useStrategy(store, editStrategy)
  const history = useRaceHistory(store)
  const input = strategyInputs(state, plan, { members })
  if (!input) return null
  const data = calculateStrategy(input)
  return {
    state, plan, edit, undo, data, input, history,
    current: data.stints.find((s) => s.isCurrent),
    next: data.stints.find((s) => s.isNext),
    driverColor: (user) => input.drivers.find((d) => d.user === user)?.color ?? '#7a8296',
  }
}
