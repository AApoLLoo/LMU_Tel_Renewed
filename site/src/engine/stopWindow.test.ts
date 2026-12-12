import { fuelMargin, lastPossibleLap } from './stopWindow'

test('last_possible_lap_is_the_tighter_of_fuel_and_energy', () => {
  expect(lastPossibleLap({ currentLap: 181, fuelL: 42.3, fuelPerLap: 4.6, veFraction: 0.61, vePerLapPct: 3.4 })).toBe(190)
  // Energy tighter than fuel.
  expect(lastPossibleLap({ currentLap: 181, fuelL: 42.3, fuelPerLap: 4.6, veFraction: 0.2, vePerLapPct: 3.4 })).toBe(186)
})

test('last_possible_lap_ignores_energy_without_it', () => {
  expect(lastPossibleLap({ currentLap: 10, fuelL: 30, fuelPerLap: 3, veFraction: null, vePerLapPct: 3 })).toBe(20)
  expect(lastPossibleLap({ currentLap: 10, fuelL: 30, fuelPerLap: 3, veFraction: 0.5, vePerLapPct: 0 })).toBe(20)
})

test('last_possible_lap_unknown_without_fuel', () => {
  expect(lastPossibleLap({ currentLap: 10, fuelL: null, fuelPerLap: 3, veFraction: null, vePerLapPct: 0 })).toBeNull()
  expect(lastPossibleLap({ currentLap: 10, fuelL: 30, fuelPerLap: 0, veFraction: null, vePerLapPct: 0 })).toBeNull()
})

test('fuel_margin_levels', () => {
  const ok = fuelMargin({ fuelL: 42.3, fuelPerLap: 4.6, lapsToStop: 6 })
  expect(ok.level).toBe('ok')
  expect(ok.toStopL).toBeCloseTo(27.6)
  expect(ok.marginL).toBeCloseTo(14.7)
  expect(ok.marginLaps).toBeCloseTo(3.2, 1)
  expect(fuelMargin({ fuelL: 42.3, fuelPerLap: 4.6, lapsToStop: 9 }).level).toBe('low')
  expect(fuelMargin({ fuelL: 42.3, fuelPerLap: 4.6, lapsToStop: 10 }).level).toBe('out')
})
