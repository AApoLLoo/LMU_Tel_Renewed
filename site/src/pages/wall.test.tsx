import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { demoSnapshot } from '../live/demo'
import type { Garage, SiteEvent } from '../protocol'
import { renderApp, server, where, type Routes } from '../test/app'
import { garage, info, live, state } from '../test/paddock'
import type { FakeSocket } from '../test/socket'

const four = () => ['a', 'b', 'c', 'd'].map((id) => garage({ id, name: `Écurie ${id.toUpperCase()}`, live: live({ driver: `Pilote ${id}` }), visit: { token: `pass-${id}`, team_id: `team-${id}`, engineer: false } }))
/** The app's answer may change while the wall is open. */
let garages: Garage[]
function wall(more: Routes = {}) {
  const calls = server({
    'GET /pc/paddock': () => [200, state(info({ garages }))],
    'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]],
    ...more,
  })
  return { calls, ...renderApp('/paddock/mur') }
}
const choose = (screens: 1 | 2 | 4, ids: (string | null)[], auto = false) =>
  localStorage.setItem('nmfs.mur', JSON.stringify({ screens, auto, slots: ids.map((garage) => ({ garage, pinned: false })) }))
const kept = () => JSON.parse(localStorage.getItem('nmfs.mur')!) as { screens: number; auto: boolean; slots: { garage: string | null; pinned: boolean }[] }
const screenNo = (n: number) => screen.getByRole('region', { name: `Écran ${n}` })
const text = (n: number) => screenNo(n).textContent!
const snapshot = (over: object = {}): SiteEvent => ({ t: 'snapshot', ...demoSnapshot(4500), laps: [], field_history: { laps: [], stops: [] }, ...over })
const enter = (s: FakeSocket, over: object = {}) => act(() => {
  s.open()
  s.receive({ t: 'welcome', role: 'member' })
  s.receive(snapshot(over))
})

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nmfs.token', 'jwt')
  localStorage.setItem('nmfs.solo', '1')
  garages = four()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('the_paddock_leads_to_the_wall', async () => {
  server({ 'GET /pc/paddock': () => [200, state(info({ garages }))], 'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]] })
  renderApp('/paddock')
  fireEvent.click(await screen.findByRole('link', { name: "Mur d'écrans" }))
  await waitFor(() => expect(where()).toBe('/paddock/mur'))
  expect((await screen.findByRole('link', { name: 'Paddock' })).getAttribute('href')).toBe('/paddock')
})

test('the_wall_shows_the_garages_chosen', async () => {
  choose(4, ['a', 'b', 'c', 'd'])
  const { sockets } = wall()
  await waitFor(() => expect(sockets).toHaveLength(4))
  act(() => sockets.forEach((s) => s.open()))
  expect(sockets.map((s) => s.sent)).toEqual(['a', 'b', 'c', 'd'].map((id) => [{ t: 'hello', protocol_version: 1, token: `pass-${id}`, team_id: `team-${id}`, light: true }]))
  expect(sockets.map((s) => new URL(s.url).pathname)).toEqual(['a', 'b', 'c', 'd'].map((id) => `/pc/garages/${id}/ws/site`))
  // The card is read until their screen answers.
  expect(text(2)).toContain('Pilote b')
  expect(within(screenNo(2)).getByRole('link', { name: 'Visiter Écurie B' }).getAttribute('href')).toBe('/paddock/b')
  enter(sockets[1]!)
  expect(within(screenNo(2)).getByRole('group', { name: 'Carte du circuit' })).toBeTruthy()
  // Fewer screens: the others are let go, and come back as they were.
  fireEvent.click(screen.getByRole('button', { name: '2 écrans' }))
  expect(sockets.map((s) => s.closed)).toEqual([false, false, true, true])
  expect(screen.queryByRole('region', { name: 'Écran 3' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '4 écrans' }))
  await waitFor(() => expect(sockets).toHaveLength(6))
})

test('my_race_costs_nobody_anything', async () => {
  choose(1, ['a'])
  const { sockets } = wall()
  await waitFor(() => expect(sockets).toHaveLength(1))
  fireEvent.change(within(screenNo(1)).getByLabelText("Garage de l'écran 1"), { target: { value: 'moi' } })
  await waitFor(() => expect(sockets).toHaveLength(2))
  act(() => sockets[1]!.open())
  expect([sockets[0]!.closed, new URL(sockets[1]!.url).pathname]).toEqual([true, '/ws/site'])
  expect(sockets[1]!.sent[0]).toMatchObject({ token: 'jwt', team_id: 'seul', light: true })
  expect(kept().slots[0]!.garage).toBe('moi')
  expect(within(screenNo(1)).getByRole('link', { name: 'Visiter Ma course' }).getAttribute('href')).toBe('/equipe/seul')
})

test('a_screen_says_where_the_race_is', async () => {
  choose(1, ['a'])
  garages[0]!.live = live({ in_pits: false, yellow: true, last_lap_s: 230.215, ahead: { driver: 'Zoé', gap_s: 3.21 }, class_position: 5 })
  wall()
  await screen.findByRole('region', { name: 'Écran 1' })
  await waitFor(() => expect(text(1)).toContain('Max'))
  for (const part of ['P5 GT3', 'Zoé', '3.2 s', '3:50.215', '6 h 12', 'Drapeau jaune']) expect(text(1)).toContain(part)
  // Nobody known behind is not a gap of zero.
  expect(within(screenNo(1)).getByText('Derrière').closest('div')!.textContent).toContain('—')
  expect(text(1)).not.toMatch(/null|NaN|undefined/)
})

test('an_open_garage_shows_fuel_and_tyres', async () => {
  choose(2, ['a', 'b'])
  garages[1]!.level = 'timing'
  const { sockets } = wall()
  await waitFor(() => expect(sockets).toHaveLength(2))
  const car = { ...demoSnapshot(4500).car!, fuel_l: 30 }
  const averages = { fuel_per_lap: 2.5, ve_per_lap: null, lap_time: 91, laps_used: 5 }
  enter(sockets[0]!, { car, averages })
  expect(text(1)).toContain('12.0 tours')
  expect(within(screenNo(1)).getByText('Pneus')).toBeTruthy()
  // Discreet: the server sends neither, and nothing says that something is hidden.
  enter(sockets[1]!, { car: null, averages: { ...averages, fuel_per_lap: null } })
  expect(text(2)).not.toMatch(/Essence|Pneus/)
  // Without a lap to measure the fuel on, no number is made up.
  act(() => sockets[0]!.receive({ t: 'averages', fuel_per_lap: null, ve_per_lap: null, lap_time: null, laps_used: 0 }))
  expect(within(screenNo(1)).getByText('Essence').closest('div')!.textContent).toBe('Essence—')
})

test('the_circuit_of_a_discreet_garage_comes_from_my_pc', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  choose(2, ['a', 'b'])
  garages[1]!.level = 'timing'
  const { session, track_length_m } = { session: demoSnapshot(4500).session!.session_id, track_length_m: demoSnapshot(4500).field!.session.track_length_m! }
  const points = Array.from({ length: Math.ceil(track_length_m / 10) }, (_, i) => ({ d: i * 10, x: i, z: i % 50 }))
  const drawn = { points, pit: [], sectors_m: null }
  let known = [] as typeof points
  const { calls, sockets } = wall({
    ...Object.fromEntries(['a', 'b'].map((id) => [`GET /pc/garages/${id}/api/sessions/${session}/track`, [200, drawn]])),
    'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]],
    'GET /api/teams/seul/track': () => [200, { ...drawn, points: known }],
  })
  await waitFor(() => expect(sockets).toHaveLength(2))
  sockets.forEach((s) => enter(s))
  await waitFor(() => expect(text(1)).not.toContain('Le circuit se dessine'))
  expect(text(2)).toContain('Le circuit se dessine')
  expect(calls.filter((c) => JSON.stringify(c).includes('/pc/garages/b/'))).toEqual([])
  // Now discreet too: the drawing that came from them goes away.
  garages = [garage({ ...garages[0]!, level: 'timing' }), garages[1]!, garages[2]!, garages[3]!]
  await act(() => vi.advanceTimersByTimeAsync(1500))
  await waitFor(() => expect(sockets).toHaveLength(3))
  enter(sockets[2]!)
  expect(text(1)).toContain('Le circuit se dessine')
  // I drive there: my PC knows it from now on.
  known = points
  await act(() => vi.advanceTimersByTimeAsync(5500))
  await waitFor(() => expect(text(2)).not.toContain('Le circuit se dessine'))
  expect(calls.filter((c) => JSON.stringify(c).includes('/pc/garages/b/'))).toEqual([])
})

test('a_full_garage_does_not_stop_the_wall', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  choose(2, ['a', 'b'])
  const { sockets } = wall()
  await waitFor(() => expect(sockets).toHaveLength(2))
  act(() => {
    sockets[0]!.open()
    sockets[0]!.receive({ t: 'rejected', reason: 'closed', message: 'Garage plein : 4 visiteurs au plus' })
  })
  enter(sockets[1]!)
  expect(text(1)).toContain('Garage plein')
  expect(text(1)).toContain('Pilote a')
  expect([where(), sockets[1]!.closed]).toEqual(['/paddock/mur', false])
  await act(() => vi.advanceTimersByTimeAsync(8000))
  expect(sockets).toHaveLength(2)
  await act(() => vi.advanceTimersByTimeAsync(3000))
  expect(sockets).toHaveLength(3)
  enter(sockets[2]!)
  expect(text(1)).not.toContain('Garage plein')
  expect(sockets[1]!.closed).toBe(false)
})

test('a_garage_that_leaves_says_so_on_its_screen', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  choose(4, ['a', 'b', 'c', 'd'])
  const { sockets } = wall()
  await waitFor(() => expect(sockets).toHaveLength(4))
  sockets.forEach((s) => enter(s))
  garages = [garage({ ...garages[0]!, visit: null, live: null, level: 'closed' }), garage({ ...garages[1]!, here: false, visit: null, live: null, level: 'closed' }), garage({ ...garages[2]!, live: null })]
  await act(() => vi.advanceTimersByTimeAsync(1500))
  expect(text(1)).toContain('a fermé son garage')
  expect(within(screenNo(1)).queryByRole('group', { name: 'Carte du circuit' })).toBeNull()
  expect(text(2)).toContain('ne répond plus')
  // What it last showed stays, and the visit comes back by itself.
  expect(within(screenNo(2)).getByRole('group', { name: 'Carte du circuit' })).toBeTruthy()
  expect(text(4)).toContain("n'est plus là")
  expect(sockets.map((s) => s.closed)).toEqual([true, false, false, true])
})

test('nobody_on_track_is_said', async () => {
  choose(2, ['a', null])
  garages = [garage({ id: 'a', live: null })]
  const { sockets } = wall()
  await waitFor(() => expect(sockets).toHaveLength(1))
  enter(sockets[0]!, { field: null, car: null })
  expect(text(1)).toContain('Personne en piste')
  expect(text(2)).toContain('Choisis')
})

test('the_choice_is_kept', async () => {
  choose(4, ['a', 'b', 'c', 'd'])
  wall()
  await screen.findByRole('region', { name: 'Écran 1' })
  fireEvent.click(screen.getByRole('button', { name: '2 écrans' }))
  fireEvent.change(screen.getByLabelText("Garage de l'écran 2"), { target: { value: 'd' } })
  // Two screens on one garage would take two of its places: they swap.
  expect(kept().slots.map((s) => s.garage)).toEqual(['a', 'd', 'c', 'b'])
  cleanup()
  const { sockets } = wall()
  await waitFor(() => expect(sockets).toHaveLength(2))
  expect(sockets.map((s) => new URL(s.url).pathname)).toEqual(['/pc/garages/a/ws/site', '/pc/garages/d/ws/site'])
  cleanup()
  // Whatever was written there, the page opens.
  localStorage.setItem('nmfs.mur', '{"screens":3,"slots":"x"}')
  wall()
  expect(await screen.findByRole('region', { name: 'Écran 1' })).toBeTruthy()
})

test('the_first_time_the_director_fills_the_wall', async () => {
  garages.push(garage({ id: 'e', name: 'Tranquille', live: null }))
  const { sockets } = wall()
  await waitFor(() => expect(kept().slots.map((s) => s.garage)).toEqual(['a', 'b', 'c', 'd']))
  expect(kept().auto).toBe(true)
  expect(screen.getByRole('button', { name: 'Régie auto' }).getAttribute('aria-pressed')).toBe('true')
  expect(sockets).toHaveLength(4)
})

test('the_director_goes_where_it_happens_and_says_why', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  choose(1, [], true)
  const { sockets } = wall()
  await waitFor(() => expect(sockets).toHaveLength(1))
  expect(text(1)).toContain('Tour des garages')
  garages = garages.map((g) => (g.id === 'c' ? { ...g, live: { ...g.live!, finished: true } } : g))
  await waitFor(() => expect(text(1)).toContain('Arrivée : P5 GT3'), { timeout: 3000 })
  expect((within(screenNo(1)).getByLabelText("Garage de l'écran 1") as HTMLSelectElement).value).toBe('c')
  expect([sockets[0]!.closed, new URL(sockets[1]!.url).pathname]).toEqual([true, '/pc/garages/c/ws/site'])

  // Pinned, the screen stays on it.
  fireEvent.click(screen.getByRole('button', { name: "Épingler l'écran 1" }))
  expect(kept().slots[0]).toEqual({ garage: 'c', pinned: true })
  garages = garages.map((g) => (g.id === 'a' ? { ...g, live: { ...g.live!, finished: true } } : g))
  await act(() => vi.advanceTimersByTimeAsync(40_000))
  expect(sockets).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: "Épingler l'écran 1" }))
  await act(() => vi.advanceTimersByTimeAsync(1500))
  expect(sockets).toHaveLength(3)

  // Without the director, nothing moves and there is nothing to pin.
  fireEvent.click(screen.getByRole('button', { name: 'Régie auto' }))
  expect(screen.queryByRole('button', { name: /^Épingler/ })).toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(65_000))
  expect(sockets).toHaveLength(3)
  expect(text(1)).not.toContain('Tour des garages')
})

test('more_screens_again_never_show_a_garage_twice', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  choose(4, ['a', 'b', 'c', 'd'], true)
  wall()
  await screen.findByRole('region', { name: 'Écran 4' })
  fireEvent.click(screen.getByRole('button', { name: '1 écran' }))
  garages = garages.map((g) => (g.id === 'c' ? { ...g, live: { ...g.live!, finished: true } } : g))
  await waitFor(() => expect(kept().slots[0]!.garage).toBe('c'), { timeout: 3000 })
  fireEvent.click(screen.getByRole('button', { name: '4 écrans' }))
  await waitFor(() => expect(kept().slots.map((s) => s.garage).sort()).toEqual(['a', 'b', 'c', 'd']))
})

test('choosing_by_hand_pins_the_screen', async () => {
  choose(1, ['a'], true)
  wall()
  await screen.findByRole('region', { name: 'Écran 1' })
  fireEvent.change(screen.getByLabelText("Garage de l'écran 1"), { target: { value: 'b' } })
  await waitFor(() => expect(kept().slots[0]).toEqual({ garage: 'b', pinned: true }))
  expect(screen.getByRole('button', { name: "Épingler l'écran 1" }).getAttribute('aria-pressed')).toBe('true')
})

test('the_wall_is_in_the_app_only', async () => {
  localStorage.removeItem('nmfs.solo')
  wall()
  await waitFor(() => expect(where()).not.toBe('/paddock/mur'))
})
