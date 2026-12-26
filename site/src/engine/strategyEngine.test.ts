import type { FieldVehicle, PitStopTimes } from '../protocol'
import { stopSeconds } from './pitStop'
import { calculateFuelSaving, calculateStrategy, pitLossSeconds, type StrategyInput } from './strategyEngine'

const baseInput = (overrides: Partial<StrategyInput> = {}): StrategyInput => ({
  currentLap: 1,
  carCategory: 'LMP2',
  fuelCurrent: 50,
  fuelMax: 100,
  fuelAvgCons: 3.9, // 100 / 3.9 = 25.6 → 25 full laps
  veAvgCons: 0,
  veLastLapCons: 0,
  strategyEstPitTime: 0,
  currentStint: 0,
  raceTimeRemaining: 5900,
  avgLapTimeSeconds: 100,
  leaderAvgLapTime: 0,
  activeDriver: 'a',
  sessionMode: 'RACE',
  drivers: [{ user: 'a', color: '#fff', drivenS: 0 }, { user: 'b', color: '#000', drivenS: 0 }],
  stintConfig: {},
  stintNotes: {},
  fuelCons: 3.5,
  veCons: 2.5,
  tankCapacity: 100,
  isHypercar: false,
  isLMGT3: false,
  allVehicles: [],
  ...overrides,
})

describe('calculateStrategy: race length', () => {
  // On a full tank, 25 laps of 100 s.
  const full = { fuelCurrent: 100, strategyEstPitTime: 72 } // a stop: 28 + 72 = 100 s, one lap
  const car = (o: Partial<FieldVehicle>) => ({ id: 1, is_player: false, driver: 'x', ...o }) as FieldVehicle

  it('counts my own laps, less my stops', () => {
    // 5900 s: 25 laps, a stop, 25 laps, a stop, 7 laps.
    const s = calculateStrategy(baseInput(full))
    expect(s.stints.map((st) => st.lapsCount)).toEqual([25, 25, 7])
    expect(s.totalLaps).toBe(1 + 57)
  })

  it('a slower class never counts the laps of the leader', () => {
    // The leader laps in 80 s: 73 laps more for that car.
    const s = calculateStrategy(baseInput({ ...full, leaderAvgLapTime: 80 }))
    // The flag falls as it crosses the line after 5900 s, at 5920 s: 57.2 laps, and mine finishes the one it is on.
    expect(s.totalLaps).toBe(1 + 58)
  })

  it('counts the part of the lap already run', () => {
    const at = (lap_distance_m: number) => calculateStrategy(baseInput({ ...full, raceTimeRemaining: 260, trackLength: 1000, allVehicles: [car({ is_player: true, laps: 1, lap_distance_m })] })).totalLaps
    expect(at(0)).toBe(1 + 3) // 2.6 laps left: the third is finished
    expect(at(500)).toBe(1 + 4) // 3.1 from the last crossing
  })

  it('takes the lap time the game expects of my car before a timed lap', () => {
    const s = calculateStrategy(baseInput({ ...full, avgLapTimeSeconds: 0, raceTimeRemaining: 1000, allVehicles: [car({ is_player: true, estimated_lap_s: 125 })] }))
    expect(s.totalLaps).toBe(1 + 8)
  })

  it('plans a race of 24 h to its end', () => {
    const s = calculateStrategy(baseInput({ ...full, raceTimeRemaining: 24 * 3600 }))
    // A stint and its stop last 2600 s: 33 of them, then 6 laps.
    expect(s.stints).toHaveLength(34)
    expect(s.stints.at(-1)).toMatchObject({ endLap: s.totalLaps, lapsCount: 6 })
    expect(s.complete).toBe(true)
  })

  it('the flag that falls during a stop ends the race there', () => {
    expect(calculateStrategy(baseInput({ ...full, raceTimeRemaining: 2550 })).stints.map((st) => st.lapsCount)).toEqual([25])
  })
})

describe('calculateStrategy: stints', () => {
  it('limits stints by fuel for a non-hybrid car', () => {
    const s = calculateStrategy(baseInput())
    expect(s.lapsPerTank).toBe(25)
    // The current stint lasts as long as the 50 L left: 50 / 3.9 = 12.8 → 12 laps.
    // Two stops of 63 s: 57.7 laps left, the last one finished.
    expect(s.stints.map((st) => st.lapsCount)).toEqual([12, 25, 21])
    expect(s.stints[0]).toMatchObject({ startLap: 1, endLap: 13, isCurrent: true, fuel: '50.0 L (reste)' })
    expect(s.pitStopsRemaining).toBe(2)
    expect(s.activeVECons).toBe(0)
  })

  it('ends the current stint when the fuel left runs out', () => {
    const s = calculateStrategy(baseInput({ currentLap: 50, fuelCurrent: 10, raceTimeRemaining: 5000 }))
    expect(s.stints[0]).toMatchObject({ startLap: 50, endLap: 52, isCurrent: true }) // 10 / 3.9 → 2 laps
    expect(s.stints[1]!.startLap).toBe(52)
  })

  it('ends the current stint when the virtual energy left runs out', () => {
    const s = calculateStrategy(baseInput({ isHypercar: true, carCategory: 'Hypercar', veAvgCons: 10, veCurrent: 35, fuelCurrent: 100 }))
    expect(s.stints[0]!.lapsCount).toBe(3)
  })

  it('plans the current stint on a full tank while the fuel left is unknown', () => {
    expect(calculateStrategy(baseInput({ fuelCurrent: 0 })).stints[0]!.lapsCount).toBe(25)
  })

  it('limits stints by virtual energy for a hypercar', () => {
    const s = calculateStrategy(baseInput({ isHypercar: true, veAvgCons: 10, carCategory: 'Hypercar' }))
    expect(s.stints[0]!.lapsCount).toBe(10)
    expect(s.stints[0]!.virtualEnergy).toBe('100 %')
    expect(s.activeVECons).toBe(10)
  })

  it('honours a configured stint length, capped by the tank', () => {
    const s = calculateStrategy(baseInput({ stintConfig: { 1: { laps: 5 }, 2: { laps: 99 } } }))
    expect(s.stints[1]!.lapsCount).toBe(5)
    expect(s.stints[2]!.lapsCount).toBe(25)
  })

  it('keeps the end of the current stint where the plan put it', () => {
    // 20 laps planned; 8 run already, then 9 a lap later: the stint ends on the same lap.
    const at = (currentLap: number, currentStintRun: number) =>
      calculateStrategy(baseInput({ currentLap, currentStintRun, fuelCurrent: 90, stintConfig: { 0: { laps: 20 } } })).stints[0]!
    expect(at(8, 8)).toMatchObject({ ranLaps: 8, lapsCount: 12, endLap: 20 })
    expect(at(9, 9)).toMatchObject({ ranLaps: 9, lapsCount: 11, endLap: 20 })
    // Past its planned length: the car boxes this lap.
    expect(at(21, 21).lapsCount).toBe(1)
  })

  it('plans the coming stints on the consumption the team aims for', () => {
    const s = calculateStrategy(baseInput({ manualFuelTarget: 3.5 })) // 100 / 3.5 → 28 laps
    expect(s.stints[0]!.lapsCount).toBe(12) // what is in the car burns at today's rate
    expect(s.stints[1]!.lapsCount).toBe(28)
    expect(s.targetFuelCons).toBe(3.5)
  })

  it('marks past stints as done', () => {
    const s = calculateStrategy(baseInput({ currentStint: 2 }))
    expect(s.stints.slice(0, 2).every((st) => st.isDone && st.fuel === 'DONE')).toBe(true)
    expect(s.stints[2]!.isCurrent).toBe(true)
  })

  it('shows the driver actually driving on the current stint, then rotates', () => {
    const s = calculateStrategy(baseInput({ activeDriver: 'a' }))
    expect(s.stints.map((st) => st.driverId)).toEqual(['a', 'b', 'a'])
  })

  it('skips those who are away in turn, and says when the chosen one is', () => {
    // On a clock that starts at midnight UTC, the second stint runs past 0:30.
    const at = { nowMs: Date.UTC(2026, 11, 26), drivers: ['a', 'b', 'c'].map((user) => ({ user, color: '#fff', drivenS: 0 })), away: { b: [[30, 40]] as [number, number][] } }
    const plan = (over: Partial<StrategyInput>) => calculateStrategy(baseInput({ ...at, ...over })).stints.map((s) => [s.driverId, s.away])
    expect(plan({}).slice(0, 3)).toEqual([['a', false], ['c', false], ['a', false]])
    expect(plan({ stintConfig: { 1: { driver: 'b' } } }).slice(0, 3)).toEqual([['a', false], ['b', true], ['c', false]])
    expect(plan({ nowMs: undefined }).slice(0, 2)).toEqual([['a', false], ['b', false]])
    const nobody = Object.fromEntries(['a', 'b', 'c'].map((u) => [u, [[30, 90]] as [number, number][]]))
    expect(plan({ away: nobody }).slice(0, 3)).toEqual([['a', false], ['b', true], ['c', true]])
    // Back since the lap began: what is run is run.
    const car = { is_player: true, position: 1, lap_distance_m: 900, estimated_lap_s: 100 } as FieldVehicle
    expect(plan({ away: { a: [[1430, 0]] }, allVehicles: [car], trackLength: 1000 })[0]).toEqual(['a', false])
    expect(plan({ sessionMode: 'PRACTICE', stintConfig: { 1: { driver: 'b' } } })[1]).toEqual(['b', false])
  })

  it('uses the configured driver for a stint', () => {
    const s = calculateStrategy(baseInput({ stintConfig: { 1: { driver: 'a' } } }))
    expect(s.stints[1]!.driverId).toBe('a')
  })

  it('takes notes by stint index', () => {
    const s = calculateStrategy(baseInput({ stintNotes: { 1: 'pneus pluie prêts' } }))
    expect(s.stints[1]!.note).toBe('pneus pluie prêts')
  })

  it('looks ahead at most two tanks outside a race', () => {
    const s = calculateStrategy(baseInput({ sessionMode: 'PRACTICE', raceTimeRemaining: 100_000 }))
    expect(s.totalLaps).toBe(1 + 25 * 2)
  })
})

describe('calculateStrategy: pit prediction', () => {
  const car = (id: number, gap: number, is_player = false): FieldVehicle =>
    ({ id, gap_leader_s: gap, is_player, driver: `D${id}`, lap_distance_m: null }) as FieldVehicle

  it('predicts rejoin position, neighbours and traffic', () => {
    // Pit loss = 28 s lane + 35 s default stationary = 63 s → projected gap 10 + 63 = 73 s.
    const s = calculateStrategy(baseInput({
      allVehicles: [car(1, 0), car(2, 50), car(3, 70), car(4, 100), car(9, 10, true)],
    }))
    expect(s.pitPrediction).toEqual({
      predictedPosition: 4,
      predictedClassPosition: 4,
      carAhead: 'D3',
      carBehind: 'D4',
      gapToAhead: 3,
      gapToBehind: 27,
      trafficLevel: 'BUSY',
    })
  })

  it('identifies my car by is_player only, never by an id equal to my position', () => {
    // Car id 3 must not be mistaken for me just because I run P3.
    const s = calculateStrategy(baseInput({ allVehicles: [car(3, 0), car(4, 200), car(9, 10, true)] }))
    expect(s.pitPrediction).toMatchObject({ predictedPosition: 2, carAhead: 'D3', gapToAhead: 73 })
  })

  it('uses race distance when sent: lapped cars and class rivals', () => {
    // 5000 m lap in 100 s → 50 m/s; pit loss 63 s. gap_leader is left at 0 to prove distance is used.
    const at = (id: number, cls: string, laps: number, lap_distance_m: number, is_player = false): FieldVehicle =>
      ({ id, class: cls, laps, lap_distance_m, gap_leader_s: 0, is_player, driver: `D${id}` }) as FieldVehicle
    const s = calculateStrategy(baseInput({
      trackLength: 5000,
      allVehicles: [
        at(9, 'Hypercar', 10, 1000, true), // me
        at(1, 'Hypercar', 10, 3000), // 40 s ahead → stays ahead
        at(2, 'LMGT3', 9, 4000), // 40 s behind → passes me while I stop
        at(3, 'Hypercar', 9, 3000), // 60 s behind → rejoins 3 s ahead of me
        at(4, 'Hypercar', 9, 1000), // 100 s behind → stays 37 s behind
        at(5, 'LMGT3', 8, 2000), // two laps down → stays behind
      ],
    }))
    expect(s.pitPrediction).toEqual({
      predictedPosition: 4,
      predictedClassPosition: 3,
      carAhead: 'D3',
      carBehind: 'D4',
      gapToAhead: 3,
      gapToBehind: 37,
      trafficLevel: 'BUSY',
    })
  })

  it('predicts nothing when my car is not in the timing', () => {
    expect(calculateStrategy(baseInput({ allVehicles: [car(1, 0)] })).pitPrediction).toBeUndefined()
  })
})

describe('calculateFuelSaving', () => {
  const base = { lapsLeft: 40, fuelCurrent: 32, tankCapacity: 90, fuelCons: 3.1, useVE: false, veCurrent: 0, veCons: 0, pitLoss: 90 }

  it('finds the fuel per lap that drops one stop', () => {
    // Needs 40 × 3.1 = 124 L, has 32 → 92 L to add → 2 stops. One stop: (32 + 90) / 40 = 3.05 L/lap.
    const s = calculateFuelSaving(base)!
    expect(s.stopsRemaining).toBe(2)
    expect(s.fuelTarget).toBeCloseTo(3.05)
    expect(s.veTarget).toBeNull()
    expect(s.savePct).toBeCloseTo((1 - 3.05 / 3.1) * 100)
    expect(s.timeGain).toBe(90)
  })

  it('only asks to save the resource that sets the stop count', () => {
    // Energy: 30 × 8 = 240 %, has 50 → 2 stops. Fuel: 30 × 3 = 90 L, has 60 → 1 stop, already fits.
    const s = calculateFuelSaving({ ...base, lapsLeft: 30, fuelCurrent: 60, fuelCons: 3, useVE: true, veCurrent: 50, veCons: 8 })!
    expect(s.stopsRemaining).toBe(2)
    expect(s.fuelTarget).toBeNull()
    expect(s.veTarget).toBeCloseTo(5) // (50 + 100) / 30
    expect(s.savePct).toBeCloseTo(37.5)
  })

  it('returns nothing when the car already reaches the flag', () => {
    expect(calculateFuelSaving({ ...base, lapsLeft: 10, fuelCurrent: 40 })).toBeUndefined()
  })
})

describe('calculateStrategy: stop duration', () => {
  const T: PitStopTimes = {
    fuel_fill_lps: 3.4, fuel_insert_s: 1, fuel_remove_s: 1, fuel_concurrent: true,
    ve_fill_pct_s: 2.5, ve_insert_s: null, ve_remove_s: null, ve_concurrent: true,
    four_tyres_s: 12, two_tyres_s: 4.5, tyres_concurrent: false,
    driver_change_s: 25, driver_concurrent: true,
  }

  it('future_stints_carry_their_stop_duration', () => {
    const s = calculateStrategy(baseInput({ pitStopTimes: T }))
    const next = s.stints[1]!
    // 25 laps × 3.9 L = 97.5 L, less the 50 − 12 × 3.9 = 3.2 L left on arrival; 4 tyres, a → b.
    expect(next.stopS).toBeCloseTo(stopSeconds(T, { fuelL: 97.5 - 3.2, vePct: 0, tyres: 4, driverChange: true }), 6)
    expect(s.stints[0]!.stopS).toBeUndefined()
    expect(s.fuelSaving!.timeGain).toBeCloseTo(pitLossSeconds(next.stopS!), 6)
  })

  it('stop_duration_falls_back_without_game_times', () => {
    const s = calculateStrategy(baseInput({ pitStopTimes: null, strategyEstPitTime: 30 }))
    expect(s.stints.every((st) => st.stopS === undefined)).toBe(true)
    expect(s.fuelSaving!.timeGain).toBe(pitLossSeconds(30))
  })
})

describe('calculateStrategy: review fixes', () => {
  const T: PitStopTimes = {
    fuel_fill_lps: 3.4, fuel_insert_s: 1, fuel_remove_s: 1, fuel_concurrent: true,
    ve_fill_pct_s: 2.5, ve_insert_s: null, ve_remove_s: null, ve_concurrent: true,
    four_tyres_s: 12, two_tyres_s: 4.5, tyres_concurrent: false,
    driver_change_s: 25, driver_concurrent: true,
  }

  it('next_stop_counts_the_fuel_left_on_arrival', () => {
    // Current stint cut to 4 laps: arrives with 50 − 4 × 3.9 = 34.4 L; next stint needs 25 × 3.9 = 97.5 L.
    const s = calculateStrategy(baseInput({ pitStopTimes: T, stintConfig: { 0: { laps: 4 } } }))
    expect(s.stints[1]!.stopS).toBeCloseTo(stopSeconds(T, { fuelL: 97.5 - 34.4, vePct: 0, tyres: 4, driverChange: true }), 6)
  })

  it('plan_says_when_it_stops_before_the_flag', () => {
    expect(calculateStrategy(baseInput()).complete).toBe(true)
    // A consumption that makes no sense: a stop every lap for 24 h.
    expect(calculateStrategy(baseInput({ raceTimeRemaining: 24 * 3600, fuelAvgCons: 90 })).complete).toBe(false)
  })
})

describe('calculateStrategy: pit lane and empty game times', () => {
  it('measured_pit_lane_loss_replaces_the_constant', () => {
    expect(calculateStrategy(baseInput({ pitLaneLoss: 40, strategyEstPitTime: 30 })).fuelSaving!.timeGain).toBe(70)
  })

  it('empty_game_times_fall_back_to_the_estimate', () => {
    const empty: PitStopTimes = {
      fuel_fill_lps: null, fuel_insert_s: null, fuel_remove_s: null, fuel_concurrent: false,
      ve_fill_pct_s: null, ve_insert_s: null, ve_remove_s: null, ve_concurrent: false,
      four_tyres_s: null, two_tyres_s: null, tyres_concurrent: false, driver_change_s: null, driver_concurrent: false,
    }
    expect(calculateStrategy(baseInput({ pitStopTimes: empty, strategyEstPitTime: 30 })).fuelSaving!.timeGain).toBe(pitLossSeconds(30))
  })
})

describe('calculateStrategy: fuel follows energy', () => {
  it('energy_car_fuel_is_indexed_on_its_energy_at_the_measured_ratio', () => {
    // 3 L and 6 % of energy per lap: 0.5 L per % of energy. 16 laps on a full battery of energy = 96 % → 48 L.
    const s = calculateStrategy(baseInput({ carCategory: 'Hypercar', isHypercar: true, fuelAvgCons: 3, veAvgCons: 6, veCurrent: 100, fuelCurrent: 90 }))
    const next = s.stints[1]!
    expect(next.lapsCount).toBe(16)
    expect(next.fuel).toBe('48.0 L')
  })
})
