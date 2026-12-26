import { demoSnapshot } from '../live/demo'
import { driverPace } from './driverPace'
import { drivenSeconds } from './driveTime'
import { bestLap, isOver, lapBars, moments, recapText, visits } from './recap'

const snap = demoSnapshot(6 * 3600)
const lap = (n: number, over: object = {}) => ({ ...snap.laps[0]!, lap: n, lap_time: 100 + n, pit_lap: false, invalidated: false, stationary_s: null, driver: 'max', ...over })

test('over_at_the_flag_or_when_our_car_is_out', () => {
  const running = demoSnapshot(4500).field!
  expect(isOver(null)).toBe(false)
  expect(isOver(running)).toBe(false)
  expect(isOver(snap.field)).toBe(true)
  expect(isOver({ ...running, vehicles: running.vehicles.map((v) => (v.is_player ? { ...v, finish_status: 2 } : v)) })).toBe(true)
})

test('best_lap_skips_deleted_pit_and_untimed_laps', () => {
  expect(bestLap([lap(1, { invalidated: true }), lap(2, { pit_lap: true }), lap(3, { lap_time: null }), lap(5), lap(4)])!.lap).toBe(4)
  expect(bestLap([])).toBeNull()
})

test('moments_in_race_order_with_the_driver_change', () => {
  const m = moments([lap(1), lap(2, { pit_lap: true, stationary_s: 61.6 }), lap(3, { driver: 'lea' }), lap(4, { driver: 'lea', pit_lap: true })], [{ from: 100, to: 190, lap: 2 }, { from: 300, to: null, lap: 3 }])
  expect(m.map((x) => [x.lap, x.title, x.text])).toEqual([
    [1, 'Meilleur tour, 1:41.000', 'max'],
    [2, 'max passe le volant à lea', "62 s à l'arrêt"],
    [2, 'Neutralisation', '1 min 30'],
    [3, 'Neutralisation', 'en cours'],
    [4, 'Arrêt au stand', ''],
  ])
})

test('a_stop_is_told_once_though_two_laps_touch_the_pits', () => {
  const pit = (n: number, stationary_s: number | null = null, driver = 'max') => lap(n, { pit_lap: true, stationary_s, driver })
  // As the game gives them: the lap in, then the lap of the stop; here two stops in a row.
  const real = [lap(28), pit(29), pit(30, 52.6), pit(31), pit(32, 11.2), lap(33)]
  expect(visits(real)).toEqual([{ lap: 29, stopS: 52.6, from: 'max', to: 'max' }, { lap: 31, stopS: 11.2, from: 'max', to: 'max' }])
  expect(moments(real, []).filter((m) => m.kind === 'stop').map((m) => [m.lap, m.text])).toEqual([[29, "53 s à l'arrêt"], [31, "11 s à l'arrêt"]])
  // The box is before the line: the stop, then the lap out.
  expect(visits([pit(5, 40), pit(6), lap(7)]).map((v) => [v.lap, v.stopS])).toEqual([[5, 40]])
  expect(visits([pit(5, 40), pit(6, 30), lap(7)]).map((v) => [v.lap, v.stopS])).toEqual([[5, 40], [6, 30]])
  // The driver changes in the middle of the two laps.
  expect(visits([lap(4), pit(5), pit(6, 60, 'lea'), lap(7, { driver: 'lea' })])).toEqual([{ lap: 5, stopS: 60, from: 'max', to: 'lea' }])
})

test('one_very_slow_lap_does_not_flatten_the_bars', () => {
  const bars = lapBars([...Array.from({ length: 40 }, (_, i) => lap(i + 1, { lap_time: 100 + (i % 5) })), lap(41, { lap_time: 400 }), lap(42, { pit_lap: true })])
  expect(bars[4]!.height).toBe(1)
  expect(bars[40]).toMatchObject({ over: 300, height: 1 })
  expect(bars[41]!.over).toBeNull()
})

test('text_names_the_result_and_every_driver', () => {
  const text = recapText({ field: snap.field!, laps: snap.laps, pace: driverPace(snap.laps), driven: drivenSeconds(snap.laps) })
  expect(text.split('\n')).toHaveLength(5)
  expect(text).toMatch(/^Demo Circuit : P2, P2 de la classe\n/)
  expect(text).not.toMatch(/NaN|undefined|null|provisoire/)
})
