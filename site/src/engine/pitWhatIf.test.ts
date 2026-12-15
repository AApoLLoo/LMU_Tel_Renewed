import type { FieldVehicle } from '../protocol'
import { pitWhatIf } from './pitWhatIf'

// 5000 m lap in 100 s → 50 m/s; pit loss 63 s.
const at = (id: number, cls: string, laps: number, lap_distance_m: number, is_player = false, estimated_lap_s = 100): FieldVehicle =>
  ({ id, class: cls, laps, lap_distance_m, gap_leader_s: 0, is_player, driver: `D${id}`, estimated_lap_s }) as FieldVehicle
const base = { trackLength: 5000, myLapTime: 100, pitLossS: 63, paceOf: (v: FieldVehicle) => v.estimated_lap_s, rivalStopLoss: () => 0 }

test('zero_laps_matches_current_prediction', () => {
  // Same field as strategyEngine's "uses race distance" test.
  const vehicles = [at(9, 'Hypercar', 10, 1000, true), at(1, 'Hypercar', 10, 3000), at(2, 'LMGT3', 9, 4000), at(3, 'Hypercar', 9, 4950), at(4, 'Hypercar', 9, 2000), at(5, 'LMGT3', 8, 2000)]
  const w = pitWhatIf({ ...base, vehicles, lapsFromNow: 0 })!
  expect([w.position, w.classPosition]).toEqual([4, 3])
})

test('faster_rival_gains_over_laps', () => {
  // The rival is 70 s behind: after my stop he is 7 s behind; 2 s a lap faster, he is ahead within 4 laps.
  const vehicles = [at(9, 'Hypercar', 10, 4500, true), at(1, 'Hypercar', 10, 1000, false, 98)]
  expect(pitWhatIf({ ...base, vehicles, lapsFromNow: 0 })!.position).toBe(1)
  const later = pitWhatIf({ ...base, vehicles, lapsFromNow: 4 })!
  expect(later.position).toBe(2)
  expect(later.around[0]).toEqual({ name: 'D1', cls: 'Hypercar', gapS: 1 })
})

test('rival_stopping_in_window_loses_his_stop', () => {
  // 20 s ahead after my stop; he stops too within 2 laps, so he ends up 43 s behind.
  const vehicles = [at(9, 'Hypercar', 10, 0, true), at(1, 'Hypercar', 9, 2850)] // 43 s behind before my stop
  const rivalStopLoss = (_v: FieldVehicle, within: number) => (within >= 2 ? 63 : 0)
  expect(pitWhatIf({ ...base, vehicles, lapsFromNow: 1, rivalStopLoss })!.position).toBe(2)
  const w = pitWhatIf({ ...base, vehicles, lapsFromNow: 2, rivalStopLoss })!
  expect(w.position).toBe(1)
  expect(w.around).toEqual([{ name: 'D1', cls: 'Hypercar', gapS: -43 }])
})

test('around_lists_two_ahead_two_behind', () => {
  const vehicles = [at(9, 'Hypercar', 10, 2500, true), ...[0, 500, 1000, 4000, 4500, 4900].map((d, i) => at(i + 1, 'LMP2', 10, d))]
  const w = pitWhatIf({ ...base, pitLossS: 0, vehicles, lapsFromNow: 0 })!
  // Gaps 48, 40, 30 ahead and -30, -40, -50 behind: the nearest two each side, furthest ahead first.
  expect(w.around.map((c) => c.name)).toEqual(['D5', 'D4', 'D3', 'D2'])
  expect(w.around.map((c) => c.gapS > 0)).toEqual([true, true, false, false])
})

test('no_player_gives_null', () => {
  expect(pitWhatIf({ ...base, vehicles: [at(1, 'LMP2', 1, 0)], lapsFromNow: 0 })).toBeNull()
})
