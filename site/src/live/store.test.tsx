import { act, render } from '@testing-library/react'
import type { Car, Env, Field, FieldLap, LapRecord, SiteEvent, Snapshot } from '../protocol'
import { createLiveStore } from './store'
import { useLive } from './useLive'

// Store tests only move these objects around; their content does not matter.
const car = { t: 'car' } as unknown as Car & { t: 'car' }
const field = { t: 'field' } as unknown as Field & { t: 'field' }
const env = { t: 'env' } as unknown as Env & { t: 'env' }
const carEvent = car as unknown as SiteEvent

const lap = (n: number, driver = 'max'): LapRecord => ({
  session_id: 's1', lap: n, driver, lap_time: 100 + n, fuel_used: 3, ve_used: null, invalidated: false, pit_lap: false, sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null,
})

const snapshot = (over: Partial<Snapshot> = {}): SiteEvent => ({
  t: 'snapshot',
  session: { session_id: 's1', kind: 'race', track: 'Spa', started_at_ms: 1 } as Snapshot['session'],
  laps: [lap(1), lap(2)],
  stints: [{ driver: 'max', first_lap: 1, last_lap: 2, laps: 2 }],
  averages: { fuel_per_lap: 3, ve_per_lap: null, lap_time: 101, laps_used: 2 },
  presence: [],
  active_driver: 'max',
  strategy: { version: 4, plan: { schema: 1 }, edited_by: 'lea' },
  chat: [],
  car: null,
  field: null,
  env: null,
  field_history: { laps: [], stops: [] }, cautions: [],
  ...over,
})

test('snapshot_replaces_everything', () => {
  const store = createLiveStore()
  store.setStatus('live')
  store.apply({ t: 'lap', ...lap(7) }, 10)
  store.apply({ t: 'active_driver', name: 'lea' }, 10)
  store.apply(snapshot(), 20)
  const s = store.getState()
  expect(s.status).toBe('live')
  expect(s.laps.map((l) => l.lap)).toEqual([1, 2])
  expect(s.activeDriver).toBe('max')
  expect(s.strategy.version).toBe(4)
  expect(s.session?.track).toBe('Spa')
  expect(s.averages.laps_used).toBe(2)
  expect(s.car).toBeNull()
})

test('lap_inserted_in_order_and_deduplicated', () => {
  const store = createLiveStore()
  store.apply(snapshot({ laps: [lap(1), lap(3)] }), 0)
  store.apply({ t: 'lap', ...lap(2) }, 1)
  store.apply({ t: 'lap', ...lap(4) }, 2)
  store.apply({ t: 'lap', ...lap(3, 'lea') }, 3)
  const laps = store.getState().laps
  expect(laps.map((l) => l.lap)).toEqual([1, 2, 3, 4])
  expect(laps[2]?.driver).toBe('max')
})

test('untouched_slices_keep_reference', () => {
  const store = createLiveStore()
  store.apply(snapshot({ field }), 0)
  const before = store.getState()
  store.apply(carEvent, 1)
  const after = store.getState()
  expect(after).not.toBe(before)
  expect(after.laps).toBe(before.laps)
  expect(after.field).toBe(before.field)
  expect(after.strategy).toBe(before.strategy)
})

test('car_event_does_not_rerender_lap_reader', () => {
  const store = createLiveStore()
  store.apply(snapshot(), 0)
  let renders = 0
  function LapReader() {
    const laps = useLive(store, (s) => s.laps)
    renders++
    return <span>{laps.length}</span>
  }
  render(<LapReader />)
  const initial = renders
  act(() => {
    for (let i = 0; i < 10; i++) store.apply(carEvent, i)
  })
  expect(renders).toBe(initial)
  act(() => store.apply({ t: 'lap', ...lap(3) }, 11))
  expect(renders).toBe(initial + 1)
})

test('last_data_at_on_live_data_only', () => {
  const store = createLiveStore()
  expect(store.getState().lastDataAt).toBeNull()
  store.apply(snapshot(), 5)
  store.apply({ t: 'lap', ...lap(3) }, 6)
  store.apply({ t: 'welcome', role: 'leader' }, 7)
  expect(store.getState().lastDataAt).toBeNull()
  expect(store.getState().role).toBe('leader')
  store.apply(carEvent, 8)
  expect(store.getState().lastDataAt).toBe(8)
  store.apply(field as unknown as SiteEvent, 9)
  expect(store.getState().lastDataAt).toBe(9)
  // The garage's data comes without anyone driving: it does not make the car live.
  store.apply(env as unknown as SiteEvent, 12)
  expect(store.getState().lastDataAt).toBe(9)
})

test('past_laps_join_the_history_and_a_new_session_clears_it', () => {
  const store = createLiveStore()
  const fl = (vehicle_id: number, lap: number): FieldLap => ({ vehicle_id, vehicle: `Car ${vehicle_id}`, driver: 'x', class: 'LMP2', lap, lap_time: 100, pit: false, sectors_s: [30, 30, 40], end_s: null })
  store.apply({ ...(snapshot() as Snapshot & { t: 'snapshot' }), laps: [lap(1)], field_history: { laps: [fl(1, 3)], stops: [] } }, 0)
  store.apply({ t: 'field_history', laps: [fl(1, 1), fl(2, 1), fl(1, 3)], stops: [] }, 1)
  expect(store.getState().fieldHistory.laps.map((l) => `${l.vehicle_id}:${l.lap}`)).toEqual(['1:1', '2:1', '1:3'])
  store.apply({ t: 'session', session_id: 's2', kind: 'race', track: 'Spa', started_at_ms: 2 }, 2)
  expect(store.getState().laps).toEqual([])
  expect(store.getState().fieldHistory).toEqual({ laps: [], stops: [] })
})

test('snapshot_replaces_field_history_and_events_append_once', () => {
  const store = createLiveStore()
  const fl = (vehicle_id: number, lap: number) => ({ vehicle_id, vehicle: `Car ${vehicle_id}`, driver: 'x', class: 'LMP2', lap, lap_time: 100, pit: false, sectors_s: [null, null, null] as [null, null, null], end_s: null })
  store.apply({ ...(snapshot() as Snapshot & { t: 'snapshot' }), field_history: { laps: [fl(1, 1)], stops: [] } }, 0)
  expect(store.getState().fieldHistory.laps).toHaveLength(1)
  store.apply({ t: 'field_lap', ...fl(1, 2) }, 1)
  store.apply({ t: 'field_lap', ...fl(1, 2) }, 2)
  store.apply({ t: 'field_lap', ...fl(2, 2) }, 3)
  const stop = { vehicle_id: 1, vehicle: 'Car 1', lap: 2, pit_in_s: 10, pit_out_s: 40 }
  store.apply({ t: 'field_stop', ...stop }, 4)
  store.apply({ t: 'field_stop', ...stop }, 5)
  const h = store.getState().fieldHistory
  expect(h.laps.map((l) => `${l.vehicle_id}:${l.lap}`)).toEqual(['1:1', '1:2', '2:2'])
  expect(h.stops).toHaveLength(1)
  store.apply(snapshot(), 6)
  expect(store.getState().fieldHistory).toEqual({ laps: [], stops: [] })
})
