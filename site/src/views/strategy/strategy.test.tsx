import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { DEMO_MEMBERS, demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Snapshot } from '../../protocol'
import type { RacePlan } from '../../strategy/plan'
import type { ComponentType } from 'react'
import AnalysisView from '../AnalysisView'
import StintsView from '../StintsView'
import WallView from '../WallView'
import { WallProvider } from '../wall/WallContext'

function setup(t = 4500, over: Partial<Snapshot> = {}, View: ComponentType = StintsView) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(t), ...over }, 0)
  // Accepted at once, as the server would echo it.
  const editStrategy = vi.fn((base: number, plan: RacePlan) => store.apply({ t: 'strategy', version: base + 1, plan, edited_by: 'demo-martin' }, 0))
  const value: DashboardValue = {
    store, team: { id: 'demo', role: 'leader' }, members: DEMO_MEMBERS.map((m) => m.username), editStrategy,
  }
  render(<DashboardContext.Provider value={value}><WallProvider><View /></WallProvider></DashboardContext.Provider>)
  return { store, editStrategy }
}

function StintsAndAnalysis() {
  return <><StintsView /><AnalysisView /></>
}

const lastPlan = (fn: ReturnType<typeof setup>['editStrategy']) => fn.mock.calls[fn.mock.calls.length - 1]![1]

test('stint_edit_sends_strategy_edit', () => {
  const { editStrategy } = setup()
  const row = screen.getByRole('row', { name: 'Relais 6' })
  fireEvent.click(row)
  const before = Number(within(row).getByLabelText('Tours du relais 6').getAttribute('data-laps'))
  fireEvent.click(within(row).getByRole('button', { name: 'Un tour de plus' }))
  expect(editStrategy).toHaveBeenCalledTimes(1)
  expect(editStrategy.mock.calls[0]![0]).toBe(1)
  expect(lastPlan(editStrategy).stints['5']).toEqual({ laps: before + 1 })
  fireEvent.change(within(row).getByLabelText('Pilote du relais 6'), { target: { value: 'demo-moreau' } })
  expect(lastPlan(editStrategy).stints['5']).toEqual({ laps: before + 1, driver: 'demo-moreau' })
})

test('row_controls_only_on_selected_row', () => {
  setup()
  expect(screen.queryAllByRole('button', { name: 'Un tour de plus' })).toHaveLength(0)
  fireEvent.click(screen.getByRole('row', { name: 'Relais 6' }))
  expect(screen.getAllByRole('button', { name: 'Un tour de plus' })).toHaveLength(1)
  // Fuel follows energy at the car's own ratio: nothing to set by hand.
  expect(screen.queryAllByRole('button', { name: /^Ratio/ })).toHaveLength(0)
  fireEvent.click(screen.getByRole('row', { name: 'Relais 7' }))
  const buttons = screen.getAllByRole('button', { name: 'Un tour de plus' })
  expect(buttons).toHaveLength(1)
  expect(screen.getByRole('row', { name: 'Relais 7' }).contains(buttons[0]!)).toBe(true)
})

test('settings_write_shared_plan', () => {
  const { editStrategy } = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Réglages de course' }))
  const ve = screen.getByLabelText('Énergie par tour (%)')
  fireEvent.change(ve, { target: { value: '7.5' } })
  fireEvent.blur(ve)
  expect(lastPlan(editStrategy).race.ve_per_lap).toBe(7.5)
  const maxDrive = screen.getByLabelText('Temps de conduite max (h)')
  fireEvent.change(maxDrive, { target: { value: '3' } })
  fireEvent.blur(maxDrive)
  expect(lastPlan(editStrategy).race.drive_max_s).toBe(3 * 3600)
  fireEvent.change(screen.getByLabelText('Couleur de demo-dubois'), { target: { value: '#ff0000' } })
  expect(lastPlan(editStrategy).drivers['demo-dubois']).toEqual({ color: '#ff0000' })
  expect(lastPlan(editStrategy).race.ve_per_lap).toBe(7.5)
})

test('pit_time_falls_back_to_the_estimate', () => {
  // Without the crew's timings the stop is the game's estimate, next to the pit lane.
  const env = { ...demoSnapshot(4500).env!, pit_stop_times: null, pit_estimate: { penalties: 10.0, total: 42 } }
  setup(4500, { env }, WallView)
  expect(within(screen.getByTestId('what-if')).getByText(/^42 \+ \d+ s$/)).toBeTruthy()
})

test('fuel_add_capped_by_tank', () => {
  const car = { ...demoSnapshot(4500).car!, fuel_l: 80, fuel_capacity_l: 90 }
  setup(4500, { car })
  // Over 4 h left at 3.1 L/lap, far more than a tank: never more than the room left in it.
  expect(within(screen.getByTestId('fuel-calculator')).getByText('+10.0 L')).toBeTruthy()
  // The next stop counts the fuel left on arrival, not today's level: see next_stop_fuel_* in inputs.test.ts.
})

test('undo_shortcut', () => {
  const { editStrategy } = setup()
  fireEvent.click(screen.getByRole('row', { name: 'Relais 6' }))
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  const once = lastPlan(editStrategy).stints['5']?.laps
  expect(once).toBeGreaterThan(0)
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(lastPlan(editStrategy).stints['5']?.laps).toBe(once! - 1)
  act(() => {
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
  })
  expect(lastPlan(editStrategy).stints['5']?.laps).toBe(once)
  expect(editStrategy).toHaveBeenCalledTimes(3)
})

test('waiting_first_lap_text', () => {
  setup(0)
  expect(screen.getAllByText(/en attente du 1er tour/).length).toBeGreaterThan(0)
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/)
})

test('waiting_without_bridge', () => {
  setup(4500, { car: null, field: null })
  expect(screen.getByText(/en attente des données du bridge/i)).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/)
})

test('stint_tyres_selector_writes_the_plan', () => {
  const { editStrategy } = setup()
  fireEvent.change(screen.getByLabelText('Pneus du relais 6'), { target: { value: '2' } })
  expect(lastPlan(editStrategy).stints['5']).toEqual({ tyres: '2' })
})

test('tyre_counter_turns_red_over_the_allocation', () => {
  const env = { ...demoSnapshot(4500).env!, tyres_available: 4 }
  setup(4500, { env })
  // Every stint after the first changes 4 tyres by default.
  const stints = screen.getAllByRole('row', { name: /^Relais \d+$/ }).length
  const counter = screen.getByTestId('tyre-count')
  expect(counter.textContent).toBe(`Pneus : ${4 * (stints - 1)} / 4`)
  expect(counter.className).toContain('text-neg')
})

test('next_stop_shows_the_calculated_time', () => {
  setup(4500, {}, WallView)
  expect(within(screen.getByTestId('what-if')).getByText('Arrêt + voie')).toBeTruthy()
})

test('track_limits_card_shows_points', () => {
  const snap = demoSnapshot(4500)
  const car = { ...snap.car!, track_limits_steps: 6 }
  const field = { ...snap.field!, session: { ...snap.field!.session, track_limits_steps_per_point: 2, track_limits_steps_per_penalty: 8 } }
  setup(4500, { car, field }, WallView)
  expect(screen.getByText('Limites de piste, 3 sur 4')).toBeTruthy()
})

test('sectors_card_lists_drivers', () => {
  setup(4500, {}, AnalysisView)
  const card = screen.getByTestId('sectors')
  expect(within(card).getAllByRole('row').length).toBeGreaterThan(1)
})

test('past_stint_tyres_can_be_corrected', () => {
  setup()
  const done = screen.getAllByRole('row', { name: /^Relais / }).filter((r) => r.className.includes('opacity-60'))
  const withSelector = done.map((r) => within(r).queryByLabelText(/^Pneus du relais/)).filter((e) => e !== null)
  expect(withSelector.length).toBeGreaterThan(0)
  for (const sel of withSelector) expect((sel as HTMLSelectElement).disabled).toBe(false)
})

test('arrow_keys_after_a_tyre_choice_change_laps_not_tyres', () => {
  setup()
  const sel = screen.getByLabelText('Pneus du relais 6') as HTMLSelectElement
  sel.focus()
  fireEvent.change(sel, { target: { value: '2' } })
  expect(document.activeElement).not.toBe(sel)
})

test('track_limits_card_says_when_the_penalty_is_reached', () => {
  const snap = demoSnapshot(4500)
  const car = { ...snap.car!, track_limits_steps: 8 }
  const field = { ...snap.field!, session: { ...snap.field!.session, track_limits_steps_per_point: 2, track_limits_steps_per_penalty: 8 } }
  setup(4500, { car, field }, WallView)
  expect(screen.getByText(/pénalité atteinte/i)).toBeTruthy()
})

test('driver_pace_card_lists_each_driver', () => {
  setup(4500, {}, AnalysisView)
  const card = screen.getByTestId('driver-pace')
  expect(within(card).getAllByRole('row').length).toBeGreaterThan(1)
  expect(within(card).getByText('Régularité')).toBeTruthy()
})

test('tyre_wear_card_warns_when_the_plan_keeps_the_set_too_long', () => {
  // The plan is edited on Relais, the warning shows on Analyse.
  setup(4500, {}, StintsAndAnalysis)
  expect(within(screen.getByTestId('tyre-wear')).queryByText(/il manque/)).toBeNull()
  // Every planned stint keeps its tyres: the current set cannot last that long.
  for (const sel of screen.getAllByLabelText(/^Pneus du relais/)) fireEvent.change(sel, { target: { value: '0' } })
  expect(within(screen.getByTestId('tyre-wear')).getByText(/il manque/)).toBeTruthy()
})

test('stint_table_shows_driver_change_times', () => {
  setup()
  expect(screen.getByRole('columnheader', { name: 'Relève' })).toBeTruthy()
  // Every stint, past ones included, says when its driver took over.
  for (const name of ['Relais 1', 'Relais 4', 'Relais 6']) {
    expect(within(screen.getByRole('row', { name })).getByText(/^\d\d:\d\d$/)).toBeTruthy()
  }
})

test('review_lists_each_stint_against_its_frozen_plan', () => {
  const { store } = setup(10800)
  const card = within(screen.getByTestId('stint-review'))
  const rows = card.getAllByRole('row', { name: /^Relais \d+ : prévu contre réel/ })
  expect(rows).toHaveLength(store.getState().stints.length)
  expect(rows.filter((r) => r.textContent!.includes('en cours'))).toHaveLength(1)
  // The demo plan is a touch optimistic: every finished stint shows what its pace cost.
  expect(rows[0]!.textContent).toMatch(/[+−]\d+\.\d s\/tour/)
  expect(rows[0]!.textContent).toMatch(/[+−]\d+ s$/)
  expect(card.getByText(/^Bilan des relais finis/).textContent).toMatch(/[+−]\d+ s/)
})

test('review_row_unfolds_its_laps', () => {
  setup(10800)
  const card = within(screen.getByTestId('stint-review'))
  expect(card.queryByRole('table', { name: 'Tours du relais 1' })).toBeNull()
  fireEvent.click(card.getAllByRole('row', { name: /^Relais 1 : prévu contre réel/ })[0]!)
  const laps = within(card.getByRole('table', { name: 'Tours du relais 1' }))
  expect(laps.getAllByRole('row').length).toBeGreaterThan(5)
})

test('review_without_frozen_plan_says_so', () => {
  const snap = demoSnapshot(10800)
  setup(10800, { strategy: { version: 1, plan: { schema: 1 }, edited_by: null } })
  const card = within(screen.getByTestId('stint-review'))
  expect(card.getAllByText('pas de plan figé').length).toBe(snap.stints.length)
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/)
})
