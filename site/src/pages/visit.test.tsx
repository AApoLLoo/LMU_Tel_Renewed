import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { demoSnapshot } from '../live/demo'
import type { Garage, PaddockState } from '../protocol'
import { renderApp, server, where, type Routes } from '../test/app'
import { garage, info, state } from '../test/paddock'

const paddock = (garages: Garage[]): PaddockState => state(info({ garages }))
const session = (id: string, laps = 1) => ({ id, kind: 'practice', track: 'Spa', started_at_ms: 0, laps })
const lap = { lap: 1, driver_name: 'Max', lap_time: 91.2, invalidated: false, avg_speed_kmh: 180, sample_count: 1, has_samples: true }

/** The app's answer may change during the visit. */
let now: PaddockState
function visit(more: Routes = {}) {
  const calls = server({
    'GET /pc/paddock': () => [200, now],
    'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]],
    'GET /pc/garages/v/api/teams/equipe/sessions': [200, [session('leur')]],
    'GET /api/teams/seul/sessions': [200, [session('leur')]],
    ...more,
  })
  return { calls, ...renderApp('/paddock/v') }
}
const tabs = () => screen.getAllByRole('tab').map((t) => t.textContent)

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nmfs.token', 'jwt')
  localStorage.setItem('nmfs.solo', '1')
  now = paddock([garage()])
})
afterEach(() => vi.unstubAllGlobals())

test('the_live_screen_goes_through_my_app', async () => {
  const { sockets } = visit()
  expect(await screen.findByText('Tu visites Vortex')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Retour au Paddock' }).getAttribute('href')).toBe('/paddock')
  await waitFor(() => expect(sockets).toHaveLength(1))
  act(() => sockets[0]!.open())
  expect(sockets[0]!.url).toMatch(/^ws:.*\/pc\/garages\/v\/ws\/site$/)
  expect(sockets[0]!.sent[0]).toMatchObject({ t: 'hello', token: 'visite', team_id: 'equipe' })
})

test('the_level_says_which_tabs', async () => {
  visit()
  await screen.findByText('Tu visites Vortex')
  expect(tabs()).toEqual(['Direct', 'Entraînement', 'Télémétrie', 'Classement', 'Analyse', 'Direction de course', 'Résumé'])
  cleanup()
  // Only when the driver shows the setup of the car.
  now = paddock([garage({ setup: true })])
  visit()
  await screen.findByText('Tu visites Vortex')
  expect(tabs()).toContain('Setup')
  cleanup()
  now = paddock([garage({ level: 'timing' })])
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'traces' }))
  visit()
  await screen.findByRole('tab', { name: 'Classement', selected: true })
  expect(tabs()).toEqual(['Classement', 'Direction de course', 'Résumé'])
  expect(JSON.parse(localStorage.getItem('nmfs.prefs')!).tab).toBe('traces')
})

test('a_discreet_garage_has_a_map_drawn_by_my_pc', async () => {
  now = paddock([garage({ level: 'timing' })])
  const { session, field } = demoSnapshot(4500)
  const points = Array.from({ length: Math.ceil(field!.session.track_length_m! / 10) }, (_, i) => ({ d: i * 10, x: i, z: i % 50 }))
  const named = `/api/teams/seul/track?name=${encodeURIComponent(session!.track)}`
  const { calls, sockets } = visit({ 'GET /api/teams/seul/track': [200, { points, pit: [], sectors_m: null }] })
  await waitFor(() => expect(sockets).toHaveLength(1))
  act(() => {
    sockets[0]!.open()
    sockets[0]!.receive({ t: 'snapshot', ...demoSnapshot(4500) })
  })
  expect(await screen.findByRole('group', { name: 'Carte du circuit' })).toBeTruthy()
  await waitFor(() => expect(screen.queryByText(/Le circuit se dessine/)).toBeNull())
  expect(calls.filter((c) => c.url.includes('/track')).map((c) => c.url.slice(c.url.indexOf('/', 8)))).toEqual([named])
  cleanup()
  // An open garage has its map in Live.
  now = paddock([garage()])
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'standings' }))
  const open = visit()
  await waitFor(() => expect(open.sockets).toHaveLength(1))
  act(() => {
    open.sockets[0]!.open()
    open.sockets[0]!.receive({ t: 'snapshot', ...demoSnapshot(4500) })
  })
  expect(await screen.findByRole('table')).toBeTruthy()
  expect(screen.queryByRole('group', { name: 'Carte du circuit' })).toBeNull()
})

test('my_sessions_are_read_at_home', async () => {
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'traces' }))
  const { calls } = visit({ 'GET /pc/garages/v/api/sessions/leur/laps': [200, [lap]], 'GET /api/sessions/leur/laps': [200, [lap]] })
  const choice = (await screen.findByLabelText('Séance du tour')) as HTMLSelectElement
  await waitFor(() => expect(choice.options).toHaveLength(2))
  expect([...choice.options].map((o) => o.textContent!.startsWith('Moi'))).toEqual([false, true])
  fireEvent.change(choice, { target: { value: choice.options[1]!.value } })
  const read = (path: string) => calls.find((c) => new URL(c.url).pathname === path)?.auth
  await waitFor(() => expect(read('/api/sessions/leur/laps')).toBe('Bearer jwt'))
  expect(read('/pc/garages/v/api/sessions/leur/laps')).toBe('Bearer visite')
})

test('a_closed_garage_sends_back_to_the_paddock', async () => {
  const { sockets } = visit()
  await waitFor(() => expect(sockets).toHaveLength(1))
  act(() => {
    sockets[0]!.open()
    sockets[0]!.receive({ t: 'rejected', reason: 'closed', message: 'Ce garage est fermé' })
  })
  await waitFor(() => expect(where()).toBe('/paddock'))
  expect(await screen.findByText('Ce garage est fermé')).toBeTruthy()
  cleanup()
  // Closed, or gone, before the visit.
  for (const garages of [[garage({ visit: null, level: 'closed' })], []]) {
    now = paddock(garages)
    visit()
    await waitFor(() => expect(where()).toBe('/paddock'))
    expect(await screen.findByText(/fermé son garage|n'est plus là/)).toBeTruthy()
    cleanup()
  }
})

test('the_visit_waits_for_a_garage_that_is_away', async () => {
  const { sockets } = visit()
  await waitFor(() => expect(sockets).toHaveLength(1))
  now = paddock([garage({ here: false, visit: null, level: 'closed' })])
  expect(await screen.findByText(/ne répond plus/, {}, { timeout: 3000 })).toBeTruthy()
  expect([where(), sockets.length, sockets[0]!.closed]).toEqual(['/paddock/v', 1, false])
  // It started again: another pass.
  now = paddock([garage({ visit: { token: 'neuf', team_id: 'equipe', engineer: false } })])
  await waitFor(() => expect(sockets).toHaveLength(2), { timeout: 3000 })
  act(() => sockets[1]!.open())
  expect(sockets[0]!.closed).toBe(true)
  expect(sockets[1]!.sent[0]).toMatchObject({ token: 'neuf' })
})

test('a_refused_pass_does_not_sign_me_out', async () => {
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'traces' }))
  const { calls, sockets } = visit({ 'GET /pc/garages/v/api/teams/equipe/sessions': [401, { error: 'Session expirée' }] })
  await waitFor(() => expect(calls.some((c) => c.url.includes('/pc/garages/v/api/'))).toBe(true))
  await waitFor(() => expect(sockets).toHaveLength(1))
  act(() => sockets[0]!.receive({ t: 'rejected', reason: 'bad_token', message: 'Session expirée' }))
  await act(async () => {})
  expect([localStorage.getItem('nmfs.token'), where()]).toEqual(['jwt', '/paddock/v'])
})

test('nothing_can_be_written_there', async () => {
  const { calls } = visit()
  await screen.findByText('Tu visites Vortex')
  for (const name of tabs()) {
    fireEvent.click(screen.getByRole('tab', { name: name! }))
    await screen.findByRole('tab', { name: name!, selected: true })
    await act(async () => {})
  }
  expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
})
