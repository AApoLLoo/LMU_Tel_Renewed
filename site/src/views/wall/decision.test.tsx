import { act, fireEvent, render, screen } from '@testing-library/react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { strategyInputs } from '../../engine/inputs'
import { calculateStrategy } from '../../engine/strategyEngine'
import { DEMO_MEMBERS, demoSnapshot } from '../../live/demo'
import { createLiveStore, type LiveStore } from '../../live/store'
import type { Field } from '../../protocol'
import { parsePlan, type RacePlan } from '../../strategy/plan'
import WallView from '../WallView'
import { WallProvider } from './WallContext'

const members = DEMO_MEMBERS.map((m) => m.username)
const TITLE = 'Safety car : on rentre ce tour ?'

/** The demo under full-course yellow with the pits open. */
function cautionField(over: Partial<Field['session']> = {}): Field {
  const f = demoSnapshot(4500).field!
  return { ...f, session: { ...f.session, yellow_flag_state: 4, game_phase: 6, ...over } }
}

function setup(car = demoSnapshot(4500).car!) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500), field: cautionField(), car }, 0)
  const editStrategy = vi.fn((base: number, plan: RacePlan) => store.apply({ t: 'strategy', version: base + 1, plan, edited_by: 'demo-martin' }, 0))
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members, editStrategy }
  render(<DashboardContext.Provider value={value}><WallProvider><WallView /></WallProvider></DashboardContext.Provider>)
  return { store, editStrategy }
}

function current(store: LiveStore) {
  const s = store.getState()
  const input = strategyInputs(s, parsePlan(s.strategy.plan), { members })!
  return { stint: calculateStrategy(input).stints.find((x) => x.isCurrent)!, lap: input.currentLap }
}

const lastPlan = (fn: ReturnType<typeof setup>['editStrategy']) => fn.mock.calls[fn.mock.calls.length - 1]![1]

test('banner_asks_and_boxes_this_lap', () => {
  const { store, editStrategy } = setup()
  const { stint, lap } = current(store)
  expect(screen.getByText(TITLE)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Rentrer ce tour' }))
  expect(lastPlan(editStrategy).stints[String(stint.id)]!.laps).toBe(lap - stint.startLap + 1)
})

test('r_key_boxes_this_lap', () => {
  const { store, editStrategy } = setup()
  const { stint, lap } = current(store)
  fireEvent.keyDown(window, { key: 'r' })
  expect(editStrategy).toHaveBeenCalledTimes(1)
  expect(lastPlan(editStrategy).stints[String(stint.id)]!.laps).toBe(lap - stint.startLap + 1)
})

test('keep_plan_hides_until_caution_ends', () => {
  vi.useFakeTimers()
  try {
    const { store } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Garder le plan' }))
    expect(screen.queryByText(TITLE)).toBeNull()
    act(() => { store.apply({ t: 'field', ...cautionField({ game_phase: 5, yellow_flag_state: 0, elapsed_s: 4600 }) }, Date.now()) })
    act(() => { vi.advanceTimersByTime(600) })
    expect(screen.queryByText(TITLE)).toBeNull()
    act(() => { store.apply({ t: 'field', ...cautionField({ elapsed_s: 4700 }) }, Date.now()) })
    act(() => { vi.advanceTimersByTime(600) })
    expect(screen.getByText(TITLE)).toBeTruthy()
  } finally {
    vi.useRealTimers()
  }
})

test('banner_without_timer_when_stopped', () => {
  setup({ ...demoSnapshot(4500).car!, speed_kmh: 0 })
  expect(screen.getByText(TITLE)).toBeTruthy()
  expect(screen.queryByText(/La ligne est dans/)).toBeNull()
})

test('rain_banner_asks_for_wets_and_keep_hides_it', () => {
  const store = createLiveStore()
  const snap = demoSnapshot(4500)
  store.apply({ t: 'snapshot', ...snap, field: { ...snap.field!, session: { ...snap.field!.session, yellow_flag_state: 0, wetness_avg: 0.6 } } }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members, editStrategy: vi.fn() }
  render(<DashboardContext.Provider value={value}><WallProvider><WallView /></WallProvider></DashboardContext.Provider>)
  expect(screen.getByText('Pluie : pneus pluie ce tour ?')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Garder le plan' }))
  expect(screen.queryByText('Pluie : pneus pluie ce tour ?')).toBeNull()
})
