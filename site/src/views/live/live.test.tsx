import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Profiler } from 'react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Field } from '../../protocol'
import LiveView from '../StandingsView'

function setup(field: Field = demoSnapshot(4500).field!) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500), field }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: [], editStrategy: () => {} }
  let renders = 0
  const r = render(
    <DashboardContext.Provider value={value}>
      <Profiler id="l" onRender={() => renders++}><LiveView /></Profiler>
    </DashboardContext.Provider>,
  )
  return { store, renders: () => renders, unmount: r.unmount }
}

const rowOf = (name: string) => screen.getByRole('row', { name: new RegExp(name) })

beforeEach(() => localStorage.clear())

test('player_row_highlighted', () => {
  setup()
  const mine = rowOf('Demo Team #7')
  expect(mine.getAttribute('aria-current')).toBe('true')
  expect(mine.className).toContain('bg-us/15')
  expect(rowOf('Rival Hyper #5 ').getAttribute('aria-current')).toBeNull()
})

test('class_label_shown', () => {
  setup()
  expect(within(rowOf('Demo Team #7')).getByText('HY')).toBeTruthy()
  expect(within(rowOf('Proto #22')).getByText('P2')).toBeTruthy()
  expect(within(rowOf('GT #46')).getByText('GT3')).toBeTruthy()
})

test('a_car_opens_all_its_laps', () => {
  const { store } = setup()
  fireEvent.click(within(rowOf('GT #46')).getByRole('button', { name: /GT #46/ }))
  const dialog = screen.getByRole('dialog', { name: /GT #46/ })
  const id = store.getState().field!.vehicles.find((v) => v.driver === 'GT #46')!.id
  const laps = store.getState().fieldHistory.laps.filter((l) => l.vehicle_id === id)
  const rows = within(dialog).getAllByRole('row').slice(1)
  expect(rows).toHaveLength(laps.length)
  // The latest first, with its three sectors.
  expect(within(rows[0]!).getAllByRole('cell')[0]!.textContent).toBe(String(laps.at(-1)!.lap))
  expect(within(rows[0]!).queryAllByText('—')).toHaveLength(0)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('blue_flag_shown_on_the_car', () => {
  const field = demoSnapshot(4500).field!
  setup({ ...field, vehicles: field.vehicles.map((v) => ({ ...v, blue_flag: v.driver === 'GT #46' })) })
  expect(within(rowOf('GT #46')).getByText('Bleu')).toBeTruthy()
  expect(screen.getAllByText('Bleu')).toHaveLength(1)
})

test('fuel_only_for_player', () => {
  const field = demoSnapshot(4500).field!
  field.vehicles = field.vehicles.map((v) => ({ ...v, fuel_fraction: v.is_player ? 0.5 : 0.3 }))
  setup(field)
  expect(within(rowOf('Demo Team #7')).getByText('50 %')).toBeTruthy()
  expect(within(rowOf('Rival Hyper #5 ')).queryByText('30 %')).toBeNull()
})

test('pit_and_garage_flagged', () => {
  const field = demoSnapshot(4500).field!
  field.vehicles = field.vehicles.map((v) => (v.driver === 'GT #46' ? { ...v, in_pits: true } : v.driver === 'GT #54' ? { ...v, in_garage: true } : v))
  setup(field)
  expect(within(rowOf('GT #46')).getByText('Stand')).toBeTruthy()
  expect(within(rowOf('GT #54')).getByText('Garage')).toBeTruthy()
})

test('class_filter_persists', () => {
  const { unmount } = setup()
  fireEvent.click(screen.getByRole('button', { name: 'GT3' }))
  expect(screen.queryByRole('row', { name: /Proto #22/ })).toBeNull()
  expect(rowOf('GT #46')).toBeTruthy()
  unmount()
  setup()
  expect(screen.getByRole('button', { name: 'GT3' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.queryByRole('row', { name: /Proto #22/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Toutes' }))
  expect(rowOf('Proto #22')).toBeTruthy()
})

test('live_does_not_rerender_on_car', () => {
  const { store, renders } = setup()
  const before = renders()
  act(() => {
    for (let i = 0; i < 10; i++) store.apply({ t: 'car', ...demoSnapshot(4500 + i).car! }, i)
  })
  expect(renders()).toBe(before)
  act(() => store.apply({ t: 'field', ...demoSnapshot(4510).field! }, 11))
  expect(renders()).toBe(before + 1)
})

test('live_timing_shows_sectors', () => {
  const f = demoSnapshot(4500).field!
  const field = { ...f, vehicles: f.vehicles.map((v, i) => (i === 0 ? { ...v, last_sectors_s: [30, 35, 35.5] as [number, number, number] } : v)) }
  setup(field)
  const row = screen.getAllByRole('row').find((r) => within(r).queryByText('30.000'))!
  expect(within(row).getByText('35.000')).toBeTruthy()
  expect(within(row).getByText('35.500')).toBeTruthy()
})

test('classes_come_from_the_race', () => {
  const field = demoSnapshot(4500).field!
  field.vehicles = field.vehicles.map((v) => (v.driver === 'Proto #22' ? { ...v, class: 'LMP2_ELMS' } : v))
  setup(field)
  expect(within(rowOf('Proto #22')).getByText('LMP2_ELMS')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'LMP2_ELMS' }))
  expect(rowOf('Proto #22')).toBeTruthy()
  expect(screen.queryByRole('row', { name: /Proto #28/ })).toBeNull()
})

test('overtakes_and_a_new_best_lap_light_up_only_when_they_happen', () => {
  const field = demoSnapshot(4500).field!
  const { store } = setup(field)
  expect(document.querySelector('.flash-won, .flash-lost, .flash-record')).toBeNull()
  const change = (name: string, over: object) => (v: Field['vehicles'][number]) => (v.driver === name ? { ...v, ...over } : v)
  act(() => store.apply({ t: 'field', ...field, vehicles: field.vehicles.map(change('Demo Team #7', { position: 1, best_lap_s: 90 })).map(change('Rival Hyper #5', { position: 2 })) }, 0))
  expect(rowOf('Demo Team #7').className).toContain('flash-won')
  expect(within(rowOf('Demo Team #7')).getByText(/1 place gagnée/)).toBeTruthy()
  expect(rowOf('Rival Hyper #5 ').className).toContain('flash-lost')
  expect(document.querySelectorAll('.flash-record')).toHaveLength(1)
  expect(document.querySelector('.flash-record')!.textContent).toBe('1:30.000')
})
