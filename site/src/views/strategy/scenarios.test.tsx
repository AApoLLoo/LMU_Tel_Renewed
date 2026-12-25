import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { DEMO_MEMBERS, demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import { parsePlan, type RacePlan } from '../../strategy/plan'
import StintsView from '../StintsView'
import { WallProvider } from '../wall/WallContext'

function setup(t: number | null, store = createLiveStore()) {
  if (t !== null) store.apply({ t: 'snapshot', ...demoSnapshot(t) }, 0)
  const editStrategy = vi.fn((base: number, plan: RacePlan) => store.apply({ t: 'strategy', version: base + 1, plan, edited_by: 'demo-martin' }, 0))
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: DEMO_MEMBERS.map((m) => m.username), editStrategy }
  render(<DashboardContext.Provider value={value}><WallProvider><StintsView /></WallProvider></DashboardContext.Provider>)
  return { store, editStrategy, plan: () => parsePlan(store.getState().strategy.plan) }
}

const lanes = () => screen.getAllByTestId('lane')

test('race_prepared_without_any_car_on_track', () => {
  const { plan } = setup(null)
  expect(lanes()).toHaveLength(1)
  expect(within(lanes()[0]!).getAllByRole('button', { name: /relais \d+ · / }).length).toBeGreaterThan(5)
  fireEvent.click(screen.getByRole('button', { name: 'Dupliquer' }))
  expect(plan().scenarios).toHaveLength(1)
  expect(lanes()).toHaveLength(2)
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/)
})

const measured = { track: 'Spa', vehicle: 'NMFS #59', laps: 23, lap_time_s: 138.2, tyre_deg_s: 0.07, fuel_per_lap: 2.6, ve_per_lap: 4.2 }
const withMeasured = (store: ReturnType<typeof createLiveStore>, track = 'Spa') => act(() => {
  const { version, plan } = store.getState().strategy
  store.apply({ t: 'strategy', version: version + 1, plan: { ...parsePlan(plan), measured: { ...measured, track } }, edited_by: 'x' }, 0)
})

test('banner_names_the_source', () => {
  const { store, plan } = setup(null)
  expect(screen.queryByText(/Mesuré à l'entraînement/)).toBeNull()
  withMeasured(store)
  const banner = screen.getByTestId('measured')
  expect(banner.textContent).toContain("Mesuré à l'entraînement : Spa, 23 tours")
  expect(banner.textContent).not.toContain('Pas utilisé')
  fireEvent.click(within(banner).getByRole('button', { name: 'Oublier' }))
  expect(plan().measured).toBeNull()
  expect(screen.queryByTestId('measured')).toBeNull()
  // As any change of the plan, it can be taken back.
  act(() => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }) })
  expect(plan().measured).toEqual(measured)
})

test('other_track_is_flagged', () => {
  const store = createLiveStore()
  const snap = demoSnapshot(4500)
  snap.field!.session.kind = 'practice'
  store.apply({ t: 'snapshot', ...snap }, 0)
  setup(null, store)
  withMeasured(store)
  expect(screen.getByTestId('measured').textContent).toContain('Pas utilisé ici : la séance est sur Demo Circuit')
  withMeasured(store, 'Demo Circuit')
  expect(screen.getByTestId('measured').textContent).not.toContain('Pas utilisé')
})

test('banner_leaves_the_race_being_run_alone', () => {
  const { store } = setup(4500)
  withMeasured(store, 'Demo Circuit')
  expect(screen.queryByTestId('measured')).toBeNull()
})

test('scenario_edited_apart_from_the_plan_then_followed', () => {
  const { plan } = setup(4500)
  const before = plan().stints
  fireEvent.click(screen.getByRole('button', { name: 'Dupliquer' }))
  const block = within(lanes()[1]!).getByRole('button', { name: /relais 6 · / })
  const laps = Number(block.getAttribute('data-laps'))
  fireEvent.click(block)
  fireEvent.click(screen.getByRole('button', { name: 'Raccourcir le relais' }))
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  fireEvent.click(within(screen.getByRole('group', { name: 'Pneus à l’arrêt' })).getByRole('button', { name: 'Garder' }))
  fireEvent.click(within(screen.getByRole('group', { name: 'Pilote' })).getByRole('button', { name: 'demo-moreau' }))
  expect(plan().scenarios[0]!.stints['5']).toEqual({ laps: laps - 2, tyres: '0', driver: 'demo-moreau' })
  expect(plan().stints).toEqual(before)
  expect(within(lanes()[1]!).getByText(/^[+−]\d+ s$/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Suivre ce plan' }))
  expect(plan().stints['5']).toEqual({ laps: laps - 2, tyres: '0', driver: 'demo-moreau' })
  act(() => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }) })
  expect(plan().stints).toEqual(before)
})

test('stint_on_track_only_changes_its_length', () => {
  setup(4500)
  fireEvent.click(within(lanes()[0]!).getByRole('button', { name: /relais 4 · / }))
  expect(screen.getByRole('button', { name: 'Raccourcir le relais' })).toBeTruthy()
  expect(screen.queryByRole('group', { name: 'Pilote' })).toBeNull()
})

test('dragging_an_edge_sends_one_edit_on_release', () => {
  Element.prototype.setPointerCapture = () => {} // jsdom knows no active pointer
  const { plan, editStrategy } = setup(4500)
  const lane = lanes()[0]!
  const track = within(lane).getByTestId('lane-track')
  track.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect
  const block = within(lane).getByRole('button', { name: /relais 6 · / })
  const laps = Number(block.getAttribute('data-laps'))
  const left = parseFloat(block.style.left) * 10
  const width = parseFloat(block.style.width) * 10
  const handle = within(lane).getByTestId('edge-5')
  fireEvent.pointerDown(handle, { clientX: left + width, button: 0 })
  fireEvent.pointerMove(handle, { clientX: left + width / 2 })
  expect(editStrategy).not.toHaveBeenCalled()
  fireEvent.pointerUp(handle, { clientX: left + width / 2 })
  expect(editStrategy).toHaveBeenCalledTimes(1)
  expect(plan().stints['5']!.laps).toBe(Math.round(laps / 2))
})

test('hypotheses_are_not_saved', () => {
  const { editStrategy } = setup(4500)
  const laps = within(lanes()[0]!).getByTestId('lane-laps').textContent
  fireEvent.change(screen.getByLabelText('Consommation'), { target: { value: '10' } })
  expect(within(lanes()[0]!).getByTestId('lane-laps').textContent).not.toBe(laps)
  expect(editStrategy).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Revenir aux mesures' }))
  expect(within(lanes()[0]!).getByTestId('lane-laps').textContent).toBe(laps)
})

test('variants_proposed_and_not_twice', () => {
  const { plan } = setup(4500)
  fireEvent.click(screen.getByRole('button', { name: 'Proposer' }))
  const n = plan().scenarios.length
  expect(n).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: 'Proposer' }))
  expect(plan().scenarios).toHaveLength(n)
  expect(screen.getByRole('status').textContent).toMatch(/Aucune autre variante/)
})

test('scenario_removed', () => {
  const { plan } = setup(4500)
  fireEvent.click(screen.getByRole('button', { name: 'Dupliquer' }))
  fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }))
  expect(plan().scenarios).toEqual([])
  expect(lanes()).toHaveLength(1)
})
