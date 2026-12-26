import type { Garage, GarageLive } from '../protocol'
import { garage, live } from '../test/paddock'
import { direct, type Direction } from './director'
import { MY_RACE, type Slot } from './slots'

/** A Paddock directed once a second, like the page does. */
function show(ids: string[], screens: number, auto = true) {
  let now = 1_000_000
  let slots: Slot[] = Array.from({ length: screens }, () => ({ garage: null, pinned: false }))
  let d: Direction | null = null
  const lives: Record<string, GarageLive | null> = Object.fromEntries(ids.map((id) => [id, live({ driver: `Pilote ${id}`, track: `Circuit ${id}` })]))
  const closed = new Set<string>()
  const run = (seconds = 1) => {
    for (let i = 0; i < seconds; i++) {
      now += 1000
      const garages: Garage[] = ids.map((id) => garage({ id, name: id.toUpperCase(), live: closed.has(id) ? null : lives[id]!, ...(closed.has(id) ? { visit: null, level: 'closed' as const } : {}) }))
      d = direct(d, garages, slots, auto, now)
      slots = d.shown.map(({ garage, pinned }) => ({ garage, pinned }))
    }
    return s
  }
  const s = {
    run,
    set: (id: string, l: Partial<GarageLive> | null) => {
      lives[id] = l && { ...(lives[id] ?? live({ driver: `Pilote ${id}`, track: `Circuit ${id}` })), ...l }
      return s
    },
    close: (id: string) => { closed.add(id); return s },
    pin: (i: number, id = slots[i]!.garage, pinned = true) => { slots = slots.map((x, n) => (n === i ? { garage: id, pinned } : x)); return s },
    on: () => slots.map((x) => x.garage),
    said: (id: string) => d!.events[id]?.text,
    turning: () => d!.turning,
  }
  return s.run()
}
const one = () => show(['a'], 1)
const zoe = (gap_s: number) => ({ driver: 'Zoé', gap_s })

test('nothing_is_said_of_a_first_card', () => {
  const s = show([], 1)
  expect(s.on()).toEqual([null])
  const all = show(['a'], 1).set('a', null)
  expect(all.said('a')).toBeUndefined()
  // Already in the pits, finished, or under yellow when first seen.
  for (const l of [live({ in_pits: true }), live({ finished: true }), live({ yellow: true, best_lap_s: 90 })]) {
    expect(direct(null, [garage({ live: l })], [{ garage: null, pinned: false }], true, 1000).events).toEqual({})
  }
})

test('a_finish_is_told', () => {
  expect(one().set('a', { finished: true }).run().said('a')).toBe('Arrivée : P5 GT3')
  expect(one().set('a', { finished: true, class_position: null }).run().said('a')).toBe('Arrivée')
})

test('a_battle_is_told_after_three_seconds_and_while_it_lasts', () => {
  const s = one().set('a', { ahead: zoe(0.62), behind: { driver: 'Léa', gap_s: 0.9 } })
  expect(s.run(3).said('a')).toBeUndefined()
  expect(s.run().said('a')).toBe('Bagarre avec Zoé à 0.6 s')
  expect(s.set('a', { ahead: zoe(0.4) }).run(60).said('a')).toBe('Bagarre avec Zoé à 0.4 s')
  expect(s.set('a', { ahead: zoe(1), behind: null }).run().said('a')).toBeUndefined()
  // A practice session has no battle, neither does a car past the flag.
  expect(one().set('a', { ahead: zoe(0.5), kind: 'practice' }).run(5).said('a')).toBeUndefined()
  expect(one().run().set('a', { ahead: zoe(0.5), finished: true }).run(30).said('a')).toBeUndefined()
})

test('a_stop_is_told_until_ten_seconds_after_the_exit', () => {
  const s = one().set('a', { in_pits: true }).run()
  expect(s.said('a')).toBe('Arrêt aux stands')
  expect(s.run(60).said('a')).toBe('Arrêt aux stands')
  // The places lost there are part of the stop.
  s.set('a', { in_pits: false, class_position: 9 }).run()
  expect(s.said('a')).toBe('Arrêt aux stands')
  expect(s.run(9).said('a')).toBe('Arrêt aux stands')
  expect(s.run(1).said('a')).toBeUndefined()
  // A car that stays in its garage is no longer news.
  expect(one().set('a', { in_pits: true }).run(119).said('a')).toBe('Arrêt aux stands')
  expect(one().set('a', { in_pits: true }).run(121).said('a')).toBeUndefined()
  expect(one().set('a', { kind: 'practice' }).run().set('a', { in_pits: true }).run().said('a')).toBeUndefined()
})

test('another_driver_is_told', () => {
  const s = one().set('a', { driver: 'Zoé' }).run()
  expect(s.said('a')).toBe('Zoé prend le volant')
  expect(s.run(19).said('a')).toBe('Zoé prend le volant')
  expect(s.run().said('a')).toBeUndefined()
})

test('a_place_won_or_lost_is_told', () => {
  expect(one().set('a', { class_position: 4 }).run().said('a')).toBe('Place gagnée : P4 GT3')
  expect(one().set('a', { class_position: 6 }).run().said('a')).toBe('Place perdue : P6 GT3')
  expect(one().set('a', { class_position: null }).run().said('a')).toBeUndefined()
  expect(one().set('a', { kind: 'qualify' }).run().set('a', { class_position: 1 }).run().said('a')).toBeUndefined()
})

test('a_best_lap_is_told', () => {
  const s = one().set('a', { best_lap_s: 107.9 }).run()
  expect(s.said('a')).toBeUndefined()
  expect(s.set('a', { best_lap_s: 107.215 }).run().said('a')).toBe('Record personnel : 1:47.215')
})

test('a_yellow_flag_is_told', () => {
  expect(one().set('a', { yellow: true }).run().said('a')).toBe('Drapeau jaune')
})

test('the_most_important_event_is_the_one_told', () => {
  const s = one().set('a', { best_lap_s: 100 }).run().set('a', { best_lap_s: 99, driver: 'Zoé', yellow: true }).run()
  expect(s.said('a')).toBe('Zoé prend le volant')
})

test('a_hole_in_the_cards_invents_nothing', () => {
  // A driver change empties the card for a moment.
  const s = show(['a', 'b'], 1).set('a', { best_lap_s: 100 }).run().set('a', null).run(5)
  expect(s.on()).toEqual(['a'])
  s.set('a', { driver: 'Zoé', class_position: 9, in_pits: true, yellow: true, best_lap_s: 90 }).run()
  expect(s.said('a')).toBe('Zoé prend le volant')
  const same = one().set('a', { class_position: 3 }).run(25).set('a', null).run(5).set('a', { driver: 'Pilote a', class_position: 9, yellow: true }).run()
  expect(same.said('a')).toBeUndefined()
  // After two minutes, or on another circuit, it is another race.
  expect(one().set('a', null).run(121).set('a', { driver: 'Zoé' }).run().said('a')).toBeUndefined()
  expect(one().set('a', { track: 'Spa', class_position: 1, driver: 'Zoé' }).run().said('a')).toBeUndefined()
})

test('enough_screens_for_all_and_nothing_moves', () => {
  const s = show(['a', 'b', 'c'], 4)
  expect(s.on()).toEqual(['a', 'b', 'c', null])
  expect(s.set('c', { finished: true }).run(90).on()).toEqual(['a', 'b', 'c', null])
  expect(s.turning()).toBe(false)
})

test('a_screen_is_kept_12_s', () => {
  const s = show(['a', 'b'], 1)
  s.set('b', { in_pits: true }).run(11)
  expect(s.on()).toEqual(['a'])
  expect(s.run().on()).toEqual(['b'])
})

test('a_finish_does_not_wait', () => {
  expect(show(['a', 'b'], 1).set('b', { finished: true }).run().on()).toEqual(['b'])
  // Two finishes at once: the first one shown keeps its screen while it is news.
  const s = show(['a', 'b'], 1).set('a', { finished: true }).set('b', { finished: true }).run(19)
  expect(s.on()).toEqual(['a'])
})

test('less_important_news_do_not_take_the_place_of_better_ones', () => {
  const s = show(['a', 'b'], 1).run(20).set('a', { in_pits: true }).set('b', { best_lap_s: 100 }).run().set('b', { best_lap_s: 99 }).run(5)
  expect(s.on()).toEqual(['a'])
})

test('news_take_the_quietest_screen', () => {
  const s = show(['a', 'b', 'c'], 2).run(15).set('a', { yellow: true }).run().set('c', { in_pits: true }).run()
  expect(s.on()).toEqual(['a', 'c'])
})

test('a_pinned_screen_never_moves', () => {
  const s = show(['a', 'b', 'c'], 2).pin(0).run(20).set('c', { finished: true }).run()
  expect(s.on()).toEqual(['a', 'c'])
  expect(s.close('a').run().on()).toEqual(['a', 'c'])
  // My own race was put there by hand: it stays, pinned or not.
  for (const pinned of [true, false]) expect(show(['a', 'b'], 1).pin(0, MY_RACE, pinned).set('b', { finished: true }).run(90).on()).toEqual([MY_RACE])
})

test('quiet_garages_take_turns', () => {
  const s = show(['a', 'b', 'c', 'd'], 2)
  expect([s.on(), s.turning()]).toEqual([['a', 'b'], true])
  expect(s.run(29).on()).toEqual(['a', 'b'])
  expect(s.run().on()).toEqual(['c', 'b'])
  expect(s.run(30).on()).toEqual(['c', 'd'])
  // The one that waited the longest comes back first.
  expect(s.run(30).on()).toEqual(['a', 'd'])
  // One whose car is not on the track is not worth a turn.
  expect(s.set('b', null).set('c', null).run(60).on()).toEqual(['a', 'd'])
})

test('a_closed_garage_leaves_the_screen', () => {
  expect(show(['a', 'b'], 1).close('a').run().on()).toEqual(['b'])
  expect(show(['a'], 1).close('a').run().on()).toEqual(['a'])
})

test('a_garage_that_stops_driving_gives_its_screen', () => {
  const s = show(['a', 'b'], 1).set('a', null)
  expect(s.run(9).on()).toEqual(['a'])
  expect(s.run(2).on()).toEqual(['b'])
})

test('two_garages_fighting_come_first', () => {
  const s = show(['a', 'b', 'c', 'd'], 2)
  s.set('a', { in_pits: true }).set('b', { in_pits: true })
  s.set('c', { track: 'Spa', ahead: { driver: 'Pilote d', gap_s: 0.5 } }).set('d', { track: 'Spa', behind: { driver: 'Pilote c', gap_s: 0.5 } })
  // Another race on another circuit since the first card: seen again, then three seconds.
  s.run(6)
  expect([...s.on()].sort()).toEqual(['c', 'd'])
})

test('without_the_director_the_news_are_still_told', () => {
  const s = show(['a', 'b'], 1, false)
  expect(s.on()).toEqual([null])
  expect(s.set('b', { finished: true }).run(60).on()).toEqual([null])
  expect(show(['a'], 1, false).set('a', { finished: true }).run().said('a')).toBe('Arrivée : P5 GT3')
})
