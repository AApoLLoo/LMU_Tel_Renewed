import type { LapRecord, SiteEvent } from '../protocol'
import { DEMO_MEMBERS, demoEvents, demoSnapshot, startDemo } from './demo'
import { createLiveStore } from './store'

const MY_MEAN_LAP = 100.6

test('snapshot_at_start_has_no_laps', () => {
  const s = demoSnapshot(0)
  expect(s.laps).toEqual([])
  expect(s.stints).toEqual([])
  expect(s.session?.kind).toBe('race')
  expect(s.active_driver).toBe('demo-martin')
  expect(s.presence.map((p) => p.user)).toEqual(DEMO_MEMBERS.map((m) => m.username))
})

test('laps_follow_lap_time', () => {
  const laps = demoSnapshot(3600).laps
  expect(Math.abs(laps.length - 3600 / MY_MEAN_LAP)).toBeLessThanOrEqual(1)
  expect(laps.map((l) => l.lap)).toEqual(laps.map((_, i) => i + 1))
  // Events between two times add exactly the laps completed in between.
  const added = demoEvents(3600, 4000).filter((e): e is SiteEvent & LapRecord & { t: 'lap' } => e.t === 'lap')
  expect(added.map((l) => l.lap)).toEqual(
    demoSnapshot(4000).laps.slice(laps.length).map((l) => l.lap),
  )
})

test('driver_changes_every_stint', () => {
  const s = demoSnapshot(6 * 3600)
  expect(s.stints.length).toBeGreaterThan(3)
  s.stints.slice(0, -1).forEach((st) => expect(st.laps).toBe(12))
  const drivers = s.stints.map((st) => st.driver)
  expect(drivers.slice(0, 4)).toEqual(['demo-martin', 'demo-dubois', 'demo-moreau', 'demo-martin'])
  expect(s.laps.filter((l) => l.pit_lap).map((l) => l.lap).slice(0, 2)).toEqual([12, 24])
})

test('rain_in_window', () => {
  const raining = (t: number) => demoSnapshot(t).field?.session.raining ?? 0
  for (const t of [0, 4999, 8001, 12000]) expect(raining(t)).toBe(0)
  for (const t of [5001, 6500, 7999]) expect(raining(t)).toBeGreaterThan(0)
})

test('fuel_never_above_tank', () => {
  for (let t = 0; t <= 6 * 3600; t += 97) {
    const car = demoSnapshot(t).car!
    expect(car.fuel_l!).toBeGreaterThan(0)
    expect(car.fuel_l!).toBeLessThanOrEqual(car.fuel_capacity_l!)
    expect(car.ve_fraction!).toBeGreaterThanOrEqual(0)
    expect(car.ve_fraction!).toBeLessThanOrEqual(1)
  }
})

test('demo_edit_bumps_version', () => {
  vi.useFakeTimers()
  const store = createLiveStore()
  const demo = startDemo(store)
  expect(store.getState().status).toBe('live')
  expect(store.getState().role).toBe('leader')
  const v = store.getState().strategy.version
  demo.editStrategy(v, { schema: 1, notes: 'essai' })
  expect(store.getState().strategy.version).toBe(v + 1)
  expect(store.getState().strategy.plan).toEqual({ schema: 1, notes: 'essai' })
  const laps = store.getState().laps.length
  vi.advanceTimersByTime(60_000)
  expect(store.getState().laps.length).toBeGreaterThan(laps)
  demo.stop()
  const after = store.getState()
  vi.advanceTimersByTime(60_000)
  expect(store.getState()).toBe(after)
  vi.useRealTimers()
})

test('demo_rivals_stop_and_history_matches_field', () => {
  const s = demoSnapshot(3 * 3600)
  for (const v of s.field!.vehicles) {
    const stops = s.field_history.stops.filter((st) => st.vehicle_id === v.id)
    if (!v.is_player) expect(stops.length).toBeGreaterThanOrEqual(2)
    expect(stops.length).toBe(v.pit_stops)
    expect(s.field_history.laps.filter((l) => l.vehicle_id === v.id)).toHaveLength(v.laps!)
  }
  // Rivals do not all stop on the same laps.
  const firstStops = new Set(s.field_history.stops.filter((st) => st.pit_in_s !== null).map((st) => `${st.lap}`))
  expect(firstStops.size).toBeGreaterThan(3)
  // The events between two times add exactly what the later snapshot has more.
  const later = demoSnapshot(3 * 3600 + 600)
  const ev = demoEvents(3 * 3600, 3 * 3600 + 600)
  expect(ev.filter((e) => e.t === 'field_lap')).toHaveLength(later.field_history.laps.length - s.field_history.laps.length)
  expect(ev.filter((e) => e.t === 'field_stop')).toHaveLength(later.field_history.stops.length - s.field_history.stops.length)
})
