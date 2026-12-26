import type { Seal } from '../protocol'
import type { StrategyInput } from './strategyEngine'
import { judge, planOf, ranked, verdict } from './sealed'

const input = (o: Partial<StrategyInput>): StrategyInput => ({
  currentLap: 10, carCategory: 'LMP2', fuelCurrent: 60, fuelMax: 90, fuelAvgCons: 3, veAvgCons: 0, veLastLapCons: 0, strategyEstPitTime: 0,
  currentStint: 0, raceTimeRemaining: 20000, avgLapTimeSeconds: 200, leaderAvgLapTime: 200, activeDriver: 'a', sessionMode: 'RACE',
  drivers: [], stintConfig: {}, stintNotes: {}, fuelCons: 3, veCons: 0, tankCapacity: 90, isHypercar: false, isLMGT3: false, allVehicles: [], ...o,
})

const seal = (planned: number[] | null, stops: number[], s: Partial<Seal> = {}): Seal => ({
  session_id: 's', track: 'Le Mans', at_ms: 0, lap: 0, opened: true, over: true, plan: planned && { stops: planned, laps: 187 }, stops, laps: 185, class_position: 2, ...s,
})

test('a_plan_is_judged_on_its_stops', () => {
  expect(judge(seal([30, 60, 90], [29, 60, 93]))).toEqual({ planned: [30, 60, 90], done: [29, 60, 93], extra: 0, meanGap: 4 / 3, lapsGap: -2 })
  expect(judge(seal([30, 60], [30, 58, 80]))).toMatchObject({ extra: 1, meanGap: 1 })
  expect(judge(seal([30, 60], [33]))).toMatchObject({ extra: -1, meanGap: 3 })
  expect(judge(seal([], [40]))).toMatchObject({ extra: 1, meanGap: null })
  expect(judge(seal(null, [30], { opened: false }))).toBeNull()
  // Mine, that I can read before the others do.
  expect(judge(seal([30], [30], { opened: false }))).toBeNull()
})

test('the_verdict_in_words', () => {
  expect(verdict(seal([30, 60, 90], [29, 60, 93]))).toBe('3 arrêts prévus, 3 faits, à 1,3 tour près. 2 tours de moins que prévu.')
  expect(verdict(seal([30], [30], { laps: 187 }))).toBe('1 arrêt prévu, 1 fait, au tour près. Autant de tours que prévu.')
  expect(verdict(seal([30], [33], { laps: 188 }))).toBe('1 arrêt prévu, 1 fait, à 3 tours près. 1 tour de plus que prévu.')
  expect(verdict(seal([30, 60], [30, 58, 80]))).toBe('2 arrêts prévus, 3 faits. 2 tours de moins que prévu.')
  expect(verdict(seal([30, 60], []))).toBe('2 arrêts prévus, aucun fait. 2 tours de moins que prévu.')
  expect(verdict(seal([], []))).toBe('Aucun arrêt prévu, aucun fait. 2 tours de moins que prévu.')
  expect(verdict(seal([30, 60], [31], { over: false, laps: 40 }))).toBe('2 arrêts prévus, 1 fait jusqu’ici.')
})

test('the_fairest_plan_comes_first', () => {
  const of = (...all: [string, Seal][]) => {
    const { best, order } = ranked(all.map(([id, s]) => ({ id, seal: s })))
    return [best?.id ?? null, order.map((x) => x.id).join('')]
  }
  const exact = seal([30, 60], [30, 60])
  const far = seal([30, 60], [40, 70])
  const oneMore = seal([30, 60], [30, 60, 90])
  expect(of(['a', oneMore], ['b', far], ['c', exact])).toEqual(['c', 'cba'])
  expect(of(['a', seal([30], [30], { laps: 180 })], ['b', seal([30], [30])])).toEqual(['b', 'ba'])
  // Alone, or the same: nobody was more right.
  expect(of(['a', exact])).toEqual([null, 'a'])
  expect(of(['a', exact], ['b', exact])).toEqual([null, 'ab'])
  // A race still going, a plan still sealed, a race without any stop.
  expect(of(['a', seal(null, [], { opened: false, over: false })], ['b', seal([30], [30], { over: false })], ['c', seal([], [])], ['d', far])).toEqual([null, 'dcba'])
})

test('what_is_sealed_is_what_remains', () => {
  const plan = (o: Partial<StrategyInput> = {}) => planOf(input(o))
  // 20000 s less three stops of 63 s: 99.1 laps, the last one finished.
  expect(plan()).toEqual({ laps: 110, stops: [30, 60, 90] })
  // A stop already made is no part of it.
  expect(plan({ currentStint: 2 })).toEqual({ laps: 110, stops: [30, 60, 90] })
  // A class slower than the leader's finishes with fewer laps: the stops it will never make are not promised.
  expect(plan({ avgLapTimeSeconds: 400 })).toEqual({ laps: 60, stops: [30] })
  // Before a timed lap the length of the race is a guess; once time is up there is nothing left to say.
  expect(plan({ avgLapTimeSeconds: 0 })).toBeNull()
  expect(plan({ raceTimeRemaining: 0 })).toBeNull()
})

test('a_race_of_24_h_is_sealed_whole', () => {
  const start = input({ leaderAvgLapTime: 210, currentLap: 1, raceTimeRemaining: 86400, avgLapTimeSeconds: 210, fuelMax: 36, fuelCurrent: 33 })
  const whole = planOf(start)!
  // The leader takes the flag at 86520 s; less 33 stops of 63 s: 402.1 laps, the last one finished.
  expect([whole.laps, whole.stops.length, whole.stops[0], whole.stops.at(-1)]).toEqual([404, 33, 12, 396])
})
