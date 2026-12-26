import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { demoSnapshot } from '../live/demo'
import type { Garage, SiteEvent } from '../protocol'
import { renderApp, server, where } from '../test/app'
import { garage, info, live, mine, state } from '../test/paddock'
import type { FakeSocket } from '../test/socket'

const snap = demoSnapshot(4500)
/** Vortex drives « Rival Hyper #5 », in my class, in the demo's race. */
const theirs = (l = {}) => live({ track: snap.field!.session.track, class: 'Hypercar', driver: 'Rival Hyper #5', remaining_s: snap.field!.session.remaining_s, ...l })
let garages: Garage[]
let closed = false
function open(path: string) {
  const calls = server({
    'GET /pc/paddock': () => [200, state(info({ garages, mine: closed ? null : mine() }))],
    'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]],
    'GET /api/teams/seul/members': [200, []],
  })
  return { calls, ...renderApp(path) }
}
const enter = (s: FakeSocket, over: object = {}) => act(() => {
  s.open()
  s.receive({ t: 'welcome', role: 'leader' })
  s.receive({ t: 'snapshot', ...snap, ...over } as SiteEvent)
})
const page = () => document.body.textContent!

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nmfs.token', 'jwt')
  localStorage.setItem('nmfs.solo', '1')
  closed = false
  garages = [garage({ live: theirs() })]
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('the_live_tab_says_who_i_fight', async () => {
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'wall' }))
  garages.push(garage({ id: 'x', name: 'Ailleurs', live: live() }), garage({ id: 'p', name: 'Protos', live: theirs({ class: 'LMP2', driver: 'Proto #22' }) }))
  const { sockets } = open('/equipe/seul')
  await waitFor(() => expect(sockets).toHaveLength(1))
  enter(sockets[0]!)
  const line = await screen.findByRole('link', { name: /^Duel avec Vortex/ })
  expect(line.textContent).toMatch(/Duel avec Vortex : \d+\.\d s (devant|derrière)/)
  expect(line.getAttribute('href')).toBe('/paddock/duel/v')
  expect(screen.queryByRole('link', { name: /Ailleurs|Protos/ })).toBeNull()
})

test('the_paddock_says_who_is_in_my_race', async () => {
  garages.push(garage({ id: 'x', name: 'Ailleurs', live: live() }), garage({ id: 'p', name: 'Protos', live: theirs({ class: 'LMP2', driver: 'Proto #22' }) }))
  const { sockets } = open('/paddock')
  await waitFor(() => expect(sockets).toHaveLength(1))
  act(() => sockets[0]!.open())
  expect(sockets[0]!.sent[0]).toMatchObject({ token: 'jwt', team_id: 'seul', light: true })
  enter(sockets[0]!)
  const card = (name: string) => within(screen.getByRole('heading', { name }).closest('section')!)
  expect(card('Vortex').getByRole('link', { name: 'Duel avec Vortex' }).getAttribute('href')).toBe('/paddock/duel/v')
  expect(card('Protos').getByText('Dans ta course')).toBeTruthy()
  expect(card('Protos').queryByRole('link', { name: /Duel/ })).toBeNull()
  expect(card('Ailleurs').queryByText('Dans ta course')).toBeNull()
})

test('the_duel_puts_us_side_by_side', async () => {
  garages[0]!.level = 'timing'
  const { sockets } = open('/paddock/duel/v')
  await waitFor(() => expect(sockets).toHaveLength(1))
  enter(sockets[0]!)
  expect(await screen.findByRole('heading', { name: 'Duel avec Vortex' })).toBeTruthy()
  // Discreet: only what my own standings show, and nothing asked from them.
  expect(sockets).toHaveLength(1)
  expect(sockets[0]!.sent[0]).toMatchObject({ team_id: 'seul', light: false })
  expect(page()).toMatch(/Ils sont \d+\.\d s devant/)
  const row = (name: string) => [...screen.getByRole('rowheader', { name }).closest('tr')!.querySelectorAll('td')].map((c) => c.textContent)
  expect(row('Place')).toEqual(['P2 HY', 'P1 HY'])
  for (const name of ['Rythme', 'Dernier tour', 'Meilleur tour']) for (const v of row(name)) expect(v).toMatch(/^1:\d\d\.\d{3}/)
  expect(row('Arrêts')[0]).toMatch(/^\d+/)
  expect(screen.getByLabelText('Écart')).toBeTruthy()
  expect(screen.queryByRole('rowheader', { name: 'Essence' })).toBeNull()
  expect(page()).not.toMatch(/null|NaN|undefined/)
})

test('an_open_rival_also_shows_fuel_and_tyres', async () => {
  const { sockets } = open('/paddock/duel/v')
  await waitFor(() => expect(sockets).toHaveLength(1))
  enter(sockets[0]!)
  // It takes one of their places, so only once the duel is sure.
  await waitFor(() => expect(sockets).toHaveLength(2))
  const them = sockets[1]!
  expect(new URL(them.url).pathname).toBe('/pc/garages/v/ws/site')
  act(() => them.open())
  expect(them.sent[0]).toMatchObject({ token: 'visite', team_id: 'equipe', light: true })
  const row = (name: string) => [...screen.getByRole('rowheader', { name }).closest('tr')!.querySelectorAll('td')].map((c) => c.textContent)
  await waitFor(() => expect(row('Essence')[1]).toBe('—'))
  enter(them, { car: { ...snap.car!, fuel_l: 31 }, averages: { ...snap.averages, fuel_per_lap: 3.1 }, laps: [] })
  expect(row('Essence')[1]).toBe('10.0 tours')
  expect(row('Pneus')[1]).toMatch(/%$/)
})

test('a_rival_who_leaves_is_told', async () => {
  const { sockets } = open('/paddock/duel/v')
  await waitFor(() => expect(sockets.length).toBeGreaterThan(0))
  const me = sockets.find((s) => new URL(s.url).pathname === '/ws/site')!
  enter(me)
  await waitFor(() => expect(page()).toMatch(/Ils sont \d+\.\d s devant/))
  // Another driver takes their car: their name changes on the card and in my standings, the car is the same.
  const other = { ...snap.field!, vehicles: snap.field!.vehicles.map((v) => (v.driver === 'Rival Hyper #5' ? { ...v, driver: 'Zoé' } : v)) }
  garages = [garage({ live: null })]
  act(() => me.receive({ t: 'field', ...other }))
  expect(page()).toMatch(/Ils sont \d+\.\d s devant/)
  act(() => me.receive({ t: 'field', ...other, vehicles: other.vehicles.filter((v) => v.driver !== 'Zoé') }))
  expect(page()).toContain("n'est plus dans le classement")
  expect(page()).toMatch(/Ils sont \d+\.\d s devant/)
})

test('no_duel_is_said', async () => {
  garages = [garage({ live: live() })]
  const { sockets } = open('/paddock/duel/v')
  await waitFor(() => expect(sockets).toHaveLength(1))
  enter(sockets[0]!)
  expect(await screen.findByText(/Vortex n'est pas dans ta course/)).toBeTruthy()
  cleanup()
  garages = []
  open('/paddock/duel/v')
  await waitFor(() => expect(where()).toBe('/paddock'))
  cleanup()
  closed = true
  garages = [garage({ live: theirs() })]
  open('/paddock/duel/v')
  expect(await screen.findByText(/n'est pas dans ta course/)).toBeTruthy()
  fireEvent.click(screen.getByRole('link', { name: 'Paddock' }))
  await waitFor(() => expect(where()).toBe('/paddock'))
})
