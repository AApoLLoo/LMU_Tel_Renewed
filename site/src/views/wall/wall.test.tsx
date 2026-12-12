import { act, fireEvent, render, screen, within } from '@testing-library/react'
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
  const editStrategy = vi.fn()
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members, editStrategy }
  render(<DashboardContext.Provider value={value}><WallView /></DashboardContext.Provider>)
  return Object.assign(store, { editStrategy })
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

test('stale_banner_after_five_seconds', () => {
  vi.useFakeTimers()
  try {
    const store = setup()
    act(() => store.apply({ t: 'field', ...store.getState().field! }, Date.now()))
    act(() => { vi.advanceTimersByTime(4000) })
    expect(screen.queryByText(/Plus de données de/)).toBeNull()
    act(() => { vi.advanceTimersByTime(1600) })
    expect(screen.getByText(/Plus de données de/)).toBeTruthy()
  } finally {
    vi.useRealTimers()
  }
})

test('no_stale_banner_before_first_data', () => {
  setup(4500, { car: null, field: null, env: null })
  expect(screen.queryByText(/Plus de données de/)).toBeNull()
  expect(screen.getByText(/En attente des données du bridge/)).toBeTruthy()
})

test('upcoming_plus_edits_plan', () => {
  const { editStrategy } = setup()
  const rows = within(screen.getByTestId('upcoming')).getAllByRole('row')
  fireEvent.click(rows[1]!)
  fireEvent.click(screen.getByRole('button', { name: 'Un tour de plus' }))
  expect(editStrategy).toHaveBeenCalledTimes(1)
})

test('calm_line_when_no_call', () => {
  const snap = demoSnapshot(4500)
  // Green flag, before the first timed lap, with no rain forecast and no track-limit points: nothing to call.
  setup(4500, {
    field: { ...snap.field!, session: { ...snap.field!.session, yellow_flag_state: 0, game_phase: 5 } },
    averages: { ...snap.averages, lap_time: null },
    env: { ...snap.env!, forecast: { practice: [], qualify: [], race: [] } },
  })
  expect(screen.getByText('Rien à décider')).toBeTruthy()
})

test('call_keeps_the_time_it_came_up', () => {
  vi.useFakeTimers({ now: new Date(2026, 5, 13, 10, 0) })
  try {
    const snap = demoSnapshot(4500)
    const field = { ...snap.field!, session: { ...snap.field!.session, track_limits_steps_per_point: 1, track_limits_steps_per_penalty: 8 } }
    const store = setup(4500, { car: { ...snap.car!, track_limits_steps: 1 }, field })
    expect(screen.getByText('Limites de piste, 1 sur 8').parentElement!.textContent).toContain('10:00')
    act(() => { vi.advanceTimersByTime(120_000) })
    act(() => { store.apply({ t: 'car', ...store.getState().car!, track_limits_steps: 2 }, Date.now()) })
    act(() => { vi.advanceTimersByTime(600) })
    expect(screen.getByText('Limites de piste, 2 sur 8').parentElement!.textContent).toContain('10:00')
  } finally {
    vi.useRealTimers()
  }
})

test('first_lap_shows_no_broken_numbers', () => {
  // Race start: no lap timed yet, no consumption measured.
  const snap = demoSnapshot(30)
  setup(30, { averages: { fuel_per_lap: null, ve_per_lap: null, lap_time: null, laps_used: 0 }, laps: [], stints: [], car: { ...snap.car!, lap: 0 } })
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/)
})

test('upcoming_stints_show_change_times', () => {
  setup()
  const table = within(screen.getByTestId('upcoming'))
  expect(table.getByRole('columnheader', { name: 'Relève' })).toBeTruthy()
  expect(table.getAllByText(/^\d\d:\d\d$/)).toHaveLength(4)
})
