import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { demoSnapshot } from '../live/demo'
import type { Garage, MyGarage, PaddockState, SiteEvent } from '../protocol'
import { renderApp, server, where, type Routes } from '../test/app'
import type { FakeSocket } from '../test/socket'
import { garage, info, mine, state } from '../test/paddock'

const LEA = { id: 'pc-lea', name: 'Léa' }
let now: PaddockState

function open(path: string, more: Routes = {}, role = 'leader') {
  const team = path.startsWith('/equipe/') ? path.slice(8) : (now.paddock?.mine?.team_id ?? 'seul')
  const calls = server({
    'GET /api/my-lineups': [200, [{ id: team, myRole: role }]],
    [`GET /api/teams/${team}/members`]: [200, [{ username: 'pilote', role }]],
    'GET /pc/paddock': () => [200, now],
    ...more,
  })
  return { calls, ...renderApp(path) }
}
const paddock = (m: Partial<MyGarage>, garages: Garage[] = []) => state(info({ mine: mine(m), garages }))
const chat = () => screen.queryByRole('button', { name: /^Chat/ })
const tabs = () => screen.getAllByRole('tab').map((t) => t.textContent)
const MEASURED = { track: 'Spa', vehicle: 'NMFS #59', laps: 23, lap_time_s: 138.2, tyre_deg_s: 0.07, fuel_per_lap: 2.6, ve_per_lap: 4.2 }

function welcome(s: FakeSocket) {
  act(() => {
    s.open()
    s.receive({ t: 'welcome', role: 'member' })
    s.receive({ t: 'snapshot', ...demoSnapshot(4500), field: null, strategy: { version: 3, plan: { measured: MEASURED }, edited_by: 'max' }, chat: [{ from: 'max', text: 'on tient ?', at_ms: 1 }] } as SiteEvent)
  })
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nmfs.token', 'jwt')
  localStorage.setItem('nmfs.solo', '1')
  now = paddock({})
})
afterEach(() => vi.unstubAllGlobals())

test('alone_there_is_no_chat', async () => {
  open('/equipe/seul')
  await screen.findByRole('tab', { name: 'Direct' })
  await act(async () => {})
  expect(chat()).toBeNull()
  // Until someone comes to the pit wall; what was said stays after.
  now = paddock({ engineer: LEA })
  await waitFor(() => expect(chat()).toBeTruthy(), { timeout: 3000 })
  expect(screen.getByText(/Léa est à ton muret/)).toBeTruthy()
  now = paddock({})
  await waitFor(() => expect(screen.queryByText(/Léa est à ton muret/)).toBeNull(), { timeout: 3000 })
  expect(chat()).toBeTruthy()
  cleanup()
  // A team always has one, in the app or on its site.
  for (const solo of ['equipe', null]) {
    localStorage.removeItem('nmfs.solo')
    if (solo) localStorage.setItem('nmfs.solo', solo)
    open('/equipe/equipe')
    await waitFor(() => expect(chat()).toBeTruthy())
    cleanup()
  }
})

test('inviting_asks_which_pc', async () => {
  const pcs = [LEA, { id: 'pc-tom', name: 'Tom' }]
  now = paddock({}, [garage({ pcs }), garage({ id: 'absent', name: 'Absents', here: false, visit: null, pcs: [] })])
  const { calls } = open('/paddock', {
    'POST /api/teams/seul/engineer': (body) => {
      now = paddock({ engineer: pcs.find((p) => p.id === (body as { pc: string }).pc) })
      return [201, { ok: true }]
    },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Inviter au muret' }))
  const ask = within(screen.getByRole('dialog'))
  expect(ask.getByText(/ta stratégie et ton chat/)).toBeTruthy()
  fireEvent.change(ask.getByLabelText('Qui ?'), { target: { value: 'pc-tom' } })
  fireEvent.click(ask.getByRole('button', { name: 'Inviter' }))
  expect(await screen.findByText(/Tom est à ton muret/)).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ pc: 'pc-tom', name: 'Tom' })
  cleanup()

  // Only one PC: nothing to choose.
  now = paddock({}, [garage({ pcs: [LEA] })])
  open('/paddock')
  fireEvent.click(await screen.findByRole('button', { name: 'Inviter au muret' }))
  expect(screen.queryByLabelText('Qui ?')).toBeNull()
  cleanup()
  // In a team, its leader invites.
  localStorage.setItem('nmfs.solo', 'equipe')
  now = paddock({ team_id: 'equipe' }, [garage({ pcs: [LEA] })])
  open('/paddock', {}, 'member')
  await screen.findByText(/Le chef de l'équipe choisit/)
  expect(screen.queryByRole('button', { name: 'Inviter au muret' })).toBeNull()
})

test('the_banner_stops_the_invitation', async () => {
  now = paddock({ engineer: LEA })
  const { calls } = open('/equipe/seul', {
    'DELETE /api/teams/seul/engineer': () => {
      now = paddock({})
      return [200, { ok: true }]
    },
  })
  const banner = (await screen.findByText(/Léa est à ton muret/)).closest('div')!
  fireEvent.click(within(banner).getByRole('button', { name: 'Arrêter' }))
  await waitFor(() => expect(screen.queryByText(/Léa est à ton muret/)).toBeNull())
  expect(calls.some((c) => c.method === 'DELETE')).toBe(true)
  cleanup()
  localStorage.setItem('nmfs.solo', 'equipe')
  now = paddock({ team_id: 'equipe', engineer: LEA })
  open('/equipe/equipe', {}, 'member')
  await screen.findByText(/Léa est au muret/)
  expect(screen.queryByRole('button', { name: 'Arrêter' })).toBeNull()
})

test('the_card_says_who_is_on_the_pit_wall', async () => {
  now = paddock({}, [garage({ engineer: LEA })])
  open('/paddock')
  expect(await screen.findByText('Léa est au muret')).toBeTruthy()
  cleanup()
  // Already on mine: nothing to ask.
  now = paddock({ engineer: LEA }, [garage({ pcs: [LEA] })])
  open('/paddock')
  await screen.findByRole('link', { name: 'Visiter Vortex' })
  expect(screen.queryByRole('button', { name: 'Inviter au muret' })).toBeNull()
  cleanup()
  // Me: wherever I am in the app, and though the garage is closed to the others.
  const wanted = garage({ level: 'closed', engineer: { id: 'moi', name: 'Antoine' }, visit: { token: 'visite', team_id: 'equipe', engineer: true } })
  now = paddock({}, [wanted, garage({ id: 'x', name: 'Autres' })])
  open('/paddock')
  expect(await screen.findByText('Garage fermé')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Aller au muret de Vortex' }).getAttribute('href')).toBe('/paddock/v')
  cleanup()
  open('/equipe/seul')
  expect(await screen.findByText(/Vortex t'invite à son muret/)).toBeTruthy()
  expect(screen.queryByText(/Autres t'invite/)).toBeNull()
  expect(screen.getByRole('link', { name: 'Y aller' }).getAttribute('href')).toBe('/paddock/v')
})

test('the_engineer_gets_the_plan_and_the_chat', async () => {
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'stints' }))
  now = paddock({}, [garage({ level: 'closed', visit: { token: 'visite', team_id: 'equipe', engineer: true } })])
  const { calls, sockets } = open('/paddock/v', { 'GET /pc/garages/v/api/teams/equipe/members': [200, [{ username: 'max', role: 'leader' }]] })
  await screen.findByText(/Tu es au muret de Vortex/)
  expect(tabs()).toContain('Stratégie')
  await waitFor(() => expect(sockets).toHaveLength(1))
  welcome(sockets[0]!)
  await waitFor(() => expect(calls.find((c) => c.url.endsWith('/members'))?.auth).toBe('Bearer visite'))
  fireEvent.click(within(await screen.findByTestId('measured')).getByRole('button', { name: 'Oublier' }))
  expect(sockets[0]!.sent.at(-1)).toMatchObject({ t: 'strategy_edit', base_version: 3, plan: { measured: null } })
  fireEvent.click(chat()!)
  expect(screen.getByText('on tient ?')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'oui' } })
  fireEvent.submit((screen.getByLabelText('Message') as HTMLInputElement).form!)
  expect(sockets[0]!.sent.at(-1)).toEqual({ t: 'chat_send', text: 'oui' })
  // Freezing the stints is for the team's own pages.
  expect(sockets[0]!.sent.filter((m) => m.t === 'strategy_edit')).toHaveLength(1)
})

test('the_guest_becomes_a_visitor_again', async () => {
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'stints' }))
  const invited = { token: 'visite', team_id: 'equipe', engineer: true }
  now = paddock({}, [garage({ visit: invited })])
  const { sockets } = open('/paddock/v')
  await waitFor(() => expect(sockets).toHaveLength(1))
  welcome(sockets[0]!)
  await screen.findByTestId('measured')
  now = paddock({}, [garage({ visit: { ...invited, engineer: false } })])
  expect(await screen.findByText('Tu visites Vortex', {}, { timeout: 3000 })).toBeTruthy()
  expect([tabs().includes('Stratégie'), chat(), screen.queryByTestId('measured')]).toEqual([false, null, null])
  expect(sockets[0]!.closed).toBe(true)
  cleanup()
  now = paddock({}, [garage({ level: 'closed', visit: invited })])
  open('/paddock/v')
  await screen.findByText(/Tu es au muret de Vortex/)
  now = paddock({}, [garage({ level: 'closed', visit: null })])
  await waitFor(() => expect(where()).toBe('/paddock'), { timeout: 3000 })
  expect(screen.getByText('Ton relais au muret de Vortex est fini')).toBeTruthy()
})
