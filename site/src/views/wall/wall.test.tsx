import { render, screen, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { strategyInputs } from '../../engine/inputs'
import { calculateStrategy } from '../../engine/strategyEngine'
import { DEMO_MEMBERS, demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Snapshot } from '../../protocol'
import { parsePlan } from '../../strategy/plan'
import WallView from '../WallView'

const members = DEMO_MEMBERS.map((m) => m.username)

function setup(t = 4500, over: Partial<Snapshot> = {}) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(t), ...over }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members, editStrategy: vi.fn() }
  render(<DashboardContext.Provider value={value}><WallView /></DashboardContext.Provider>)
  return store
}

test('next_stop_shows_lap_driver_and_fuel', () => {
  const store = setup()
  const s = store.getState()
  const next = calculateStrategy(strategyInputs(s, parsePlan(s.strategy.plan), { members })!).stints.find((x) => x.isNext)!
  const card = within(screen.getByTestId('next-stop'))
  expect(card.getByText(/^Tour \d+/).textContent).toContain(`Tour ${next.startLap}`)
  expect(card.getAllByText(next.driverId).length).toBeGreaterThan(0)
  expect(card.getByText(/\+\d+(,\d)? L/)).toBeTruthy()
})

test('fuel_margin_has_text_not_only_colour', () => {
  setup()
  expect(within(screen.getByTestId('fuel')).getByText(/marge .* tours/)).toBeTruthy()
})

test('no_trend_before_three_laps', () => {
  setup()
  expect(screen.queryByText(/contact dans/)).toBeNull()
  expect(within(screen.getByTestId('gaps')).getByText(/^Devant/)).toBeTruthy()
})
