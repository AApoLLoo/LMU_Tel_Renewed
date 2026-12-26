import { demoSnapshot } from './demo'
import { EMPTY_HISTORY, recordHistory } from './history'
import { createLiveStore, type LiveState } from './store'

/** As from a server that says nothing of the yellows before. */
function base(): LiveState {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
  return { ...store.getState(), cautions: null }
}

/** Our car on `lap` with `ahead` s to the car in front; the car behind us `behind` s back. */
function at(s: LiveState, o: { phase?: number; elapsed?: number; lap?: number; ahead?: number | null; behind?: number | null }): LiveState {
  const f = s.field!
  const me = f.vehicles.find((v) => v.is_player)!
  const pos = me.position!
  const vehicles = f.vehicles.map((v) =>
    v.is_player ? { ...v, laps: o.lap ?? v.laps, gap_next_s: o.ahead === undefined ? v.gap_next_s : o.ahead }
      : v.position === pos + 1 ? { ...v, gap_next_s: o.behind === undefined ? v.gap_next_s : o.behind } : v)
  return { ...s, field: { ...f, vehicles, session: { ...f.session, game_phase: o.phase ?? 5, elapsed_s: o.elapsed ?? f.session.elapsed_s } } }
}

test('caution_opens_and_closes', () => {
  const s = base()
  let h = EMPTY_HISTORY
  for (const [phase, elapsed] of [[5, 100], [6, 200], [6, 260], [5, 300]] as const) h = recordHistory(h, at(s, { phase, elapsed }))
  expect(h.cautions).toEqual([{ from: 200, to: 300, lap: 45 }])
  expect(h.inCaution).toBe(false)
})

test('open_caution_has_no_end', () => {
  const s = base()
  const h = recordHistory(recordHistory(EMPTY_HISTORY, at(s, { phase: 5, elapsed: 10 })), at(s, { phase: 6, elapsed: 20 }))
  expect(h.cautions).toEqual([{ from: 20, to: null, lap: 45 }])
  expect(h.inCaution).toBe(true)
})

test('the_yellows_before_the_page_come_from_the_server', () => {
  const s = base()
  const me = s.field!.vehicles.find((v) => v.is_player)!
  const end = (lap: number) => s.fieldHistory.laps.find((l) => l.vehicle_id === me.id && l.lap === lap)!.end_s!
  const last = end(me.laps!) + 1
  const told = { ...s, cautions: [{ from_s: end(4) + 1, to_s: end(6) }, { from_s: last, to_s: null }] }
  const now = me.laps! + 1
  // Still out: the same one goes on, and ends here.
  let h = recordHistory(EMPTY_HISTORY, at(told, { phase: 6, elapsed: 4500 }))
  const before = { from: end(4) + 1, to: end(6), lap: 5 }
  expect(h.cautions).toEqual([before, { from: last, to: null, lap: now }])
  h = recordHistory(h, at(told, { phase: 5, elapsed: 4600 }))
  expect(h.cautions).toEqual([before, { from: last, to: 4600, lap: now }])
  h = recordHistory(h, at(told, { phase: 6, elapsed: 4700 }))
  expect(h.cautions).toHaveLength(3)
  // After a cut, what the server says is right.
  h = recordHistory(h, at({ ...told, cautions: [{ from_s: end(4) + 1, to_s: end(6) }] }, { phase: 5, elapsed: 4800 }))
  expect([h.cautions, h.inCaution]).toEqual([[before], false])
  // A yellow that began while nobody was there to say it.
  h = recordHistory(EMPTY_HISTORY, at({ ...s, cautions: [] }, { phase: 6, elapsed: 4500 }))
  expect(h.cautions).toEqual([{ from: 4500, to: null, lap: now }])
})

test('another_session_starts_a_new_history', () => {
  const s = base()
  const h = recordHistory(EMPTY_HISTORY, at(s, { phase: 6, elapsed: 20 }))
  expect(h.cautions).toHaveLength(1)
  expect(recordHistory(h, at({ ...s, session: { ...s.session!, session_id: 'next' } }, { phase: 5, elapsed: 1 })).cautions).toEqual([])
})

test('the_yellows_told_by_the_server_stay_with_their_session', () => {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500), cautions: [{ from_s: 100, to_s: 200 }] }, 0)
  const h = recordHistory(EMPTY_HISTORY, at(store.getState(), { elapsed: 4500 }))
  expect(h.cautions).toHaveLength(1)
  store.apply({ t: 'session', ...store.getState().session!, session_id: 'next' }, 0)
  expect(recordHistory(h, at(store.getState(), { elapsed: 1 })).cautions).toEqual([])
})

test('pit_time_runs_from_the_entry_until_the_exit', () => {
  const s = base()
  const pits = (elapsed: number, in_pits: boolean, in_garage = false) => {
    const x = at(s, { elapsed })
    return { ...x, field: { ...x.field!, vehicles: x.field!.vehicles.map((v) => (v.is_player ? { ...v, in_pits, in_garage } : v)) } }
  }
  let h = recordHistory(EMPTY_HISTORY, pits(100, false))
  expect(h.pitSince).toBeNull()
  h = recordHistory(recordHistory(h, pits(110, true)), pits(140, true))
  expect(h.pitSince).toBe(110)
  expect(recordHistory(h, pits(170, false)).pitSince).toBeNull()
  expect(recordHistory(h, pits(170, true, true)).pitSince).toBeNull()
})

test('gap_sampled_once_per_lap', () => {
  const s = base()
  let h = EMPTY_HISTORY
  h = recordHistory(h, at(s, { lap: 181, ahead: 5.4, behind: 11.8 }))
  h = recordHistory(h, at(s, { lap: 181, ahead: 5.3, behind: 11.7 }))
  h = recordHistory(h, at(s, { lap: 182, ahead: 5.1, behind: 11.9 }))
  expect(h.gapsAhead).toEqual([{ lap: 181, gap: 5.4 }, { lap: 182, gap: 5.1 }])
  expect(h.gapsBehind).toEqual([{ lap: 181, gap: 11.8 }, { lap: 182, gap: 11.9 }])
})

test('null_gap_not_recorded', () => {
  const h = recordHistory(EMPTY_HISTORY, at(base(), { lap: 181, ahead: null, behind: null }))
  expect(h.gapsAhead).toEqual([])
  expect(h.gapsBehind).toEqual([])
  expect(h.lastLap).toBe(181)
})

test('keeps_last_ten_samples', () => {
  const s = base()
  let h = EMPTY_HISTORY
  for (let lap = 1; lap <= 14; lap++) h = recordHistory(h, at(s, { lap, ahead: lap, behind: lap }))
  expect(h.gapsAhead).toHaveLength(10)
  expect(h.gapsAhead[0]).toEqual({ lap: 5, gap: 5 })
})

test('gap_series_restarts_when_the_car_ahead_changes', () => {
  // Overall positions shift whenever classes lap each other: a gap to another car is a new series.
  const s = base()
  let h = EMPTY_HISTORY
  for (let lap = 1; lap <= 3; lap++) h = recordHistory(h, at(s, { lap, ahead: 1, behind: 2 }))
  expect(h.gapsAhead).toHaveLength(3)
  const f = s.field!
  const me = f.vehicles.find((v) => v.is_player)!
  // The cars in front of and behind us swap places with others: different ids at the same positions.
  const swapped = f.vehicles.map((v) =>
    v.position === me.position! - 1 ? { ...v, id: v.id + 1000 } : v.position === me.position! + 1 ? { ...v, id: v.id + 2000 } : v)
  h = recordHistory(h, at({ ...s, field: { ...f, vehicles: swapped } }, { lap: 4, ahead: 8, behind: 9 }))
  expect(h.gapsAhead).toEqual([{ lap: 4, gap: 8 }])
  expect(h.gapsBehind).toEqual([{ lap: 4, gap: 9 }])
})

test('history_keeps_ten_tyre_samples', () => {
  let s = base()
  let h = recordHistory(EMPTY_HISTORY, s)
  for (let lap = 50; lap < 65; lap++) {
    s = at(s, { lap })
    s = { ...s, car: { ...s.car!, tyres: { ...s.car!.tyres, pressure_kpa: [lap, lap, lap, lap] } } }
    h = recordHistory(h, s)
  }
  expect(h.tyres).toHaveLength(10)
  expect(h.tyres.map((t) => t.lap)).toEqual([55, 56, 57, 58, 59, 60, 61, 62, 63, 64])
  expect(h.tyres[9]!.pressure).toEqual([64, 64, 64, 64])
})
