import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { Garage, GarageLive, PaddockInfo, PaddockState } from '../protocol'
import { renderApp, server, type, where, type Routes } from '../test/app'

const live: GarageLive = {
  track: 'Le Mans', kind: 'race', driver: 'Max', class: 'LMGT3', class_position: 5, class_cars: 14,
  remaining_s: 22320, in_pits: true, yellow: true, best_lap_s: 230.215, last_lap_s: null,
}
const garage = (g: Partial<Garage>): Garage => ({ id: 'v', name: 'Vortex', here: true, no_direct: false, seen_ms: Date.now(), level: 'open', live: null, visit: { token: 'visite', team_id: 'equipe' }, ...g })
const info = (p: Partial<PaddockInfo> = {}): PaddockInfo => ({ name: 'Les potes', code: 'PADDOCK-abc', seen_by: 2, mine: { team_id: 'seul', name: 'Antoine', level: 'open' }, garages: [], ...p })
const state = (paddock: PaddockInfo | null, s: Partial<PaddockState> = {}): PaddockState => ({ me: 'Antoine', paddock, problem: null, ...s })

function open(now: PaddockState, more: Routes = {}, role = 'leader') {
  const calls = server({
    'GET /api/my-lineups': [200, [{ id: now.paddock?.mine?.team_id ?? 'seul', myRole: role }]],
    'GET /pc/paddock': [200, now],
    ...more,
  })
  renderApp('/paddock')
  return calls
}
const card = async (name: string) => (await screen.findByRole('heading', { name })).closest('section')!

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nmfs.token', 'jwt')
  localStorage.setItem('nmfs.solo', '1')
})
afterEach(() => vi.unstubAllGlobals())

test('the_way_in_is_in_the_app_only', async () => {
  const routes: Routes = { 'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]], 'GET /api/teams/seul/members': [200, []], 'GET /pc/paddock': [200, state(null)] }
  server(routes)
  renderApp('/equipe/seul')
  fireEvent.click(await screen.findByRole('link', { name: 'Paddock' }))
  await waitFor(() => expect(where()).toBe('/paddock'))
  await waitFor(() => expect(screen.getByRole('link', { name: 'Mon tableau de bord' }).getAttribute('href')).toBe('/equipe/seul'))
  cleanup()
  localStorage.removeItem('nmfs.solo')
  renderApp('/equipe/seul')
  await screen.findByRole('link', { name: 'Équipes' })
  expect(screen.queryByRole('link', { name: 'Paddock' })).toBeNull()
  cleanup()
  renderApp('/paddock')
  await waitFor(() => expect(where()).not.toBe('/paddock'))
})

test('a_paddock_is_opened_under_a_name', async () => {
  const calls = open(state(null), { 'PUT /pc/paddock': [200, state(info())] })
  expect(await screen.findByText(/adresse Internet/)).toBeTruthy()
  expect((screen.getByLabelText('Ton nom') as HTMLInputElement).value).toBe('Antoine')
  type('Ton nom', 'Tonio')
  type('Nom du Paddock', 'Les potes')
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Paddock' }))
  expect(await screen.findByRole('heading', { name: 'Les potes' })).toBeTruthy()
  expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ me: 'Tonio', name: 'Les potes' })
})

test('a_paddock_is_joined_with_a_code', async () => {
  const calls = open(state(null), { 'PUT /pc/paddock': [422, { error: 'Ce PC ne répond pas' }] })
  await screen.findByRole('button', { name: 'Rejoindre' })
  type('Code reçu', '  PADDOCK-xyz\n')
  fireEvent.click(screen.getByRole('button', { name: 'Rejoindre' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Ce PC ne répond pas')
  expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ me: 'Antoine', code: 'PADDOCK-xyz' })
  expect((screen.getByLabelText('Code reçu') as HTMLInputElement).value).toContain('PADDOCK-xyz')
})

test('a_garage_says_how_its_race_goes', async () => {
  open(state(info({ garages: [garage({ live }), garage({ id: 'l/a', name: 'Léa', live: { ...live, class_position: null, in_pits: false, yellow: false, remaining_s: null, best_lap_s: null } })] })))
  const text = (await card('Vortex')).textContent!
  for (const part of ['Course, Le Mans', 'P5 en GT3 sur 14', 'Max au volant', 'reste 6 h 12', 'Aux stands', 'Drapeau jaune', '3:50.215']) expect(text).toContain(part)
  const lea = await card('Léa')
  expect(within(lea).getByRole('link', { name: 'Visiter Léa' }).getAttribute('href')).toBe('/paddock/l%2Fa')
  for (const part of ['—', 'P', 'reste', 'Aux stands', 'Drapeau', 'null']) expect(lea.textContent!.replace('Léa', '')).not.toContain(part)
})

test('nothing_to_visit_is_said', async () => {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(21, 40, 0)
  open(state(info({
    garages: [
      garage({ id: 'a', name: 'Fermée', level: 'closed', visit: null }),
      garage({ id: 'b', name: 'Tranquille' }),
      garage({ id: 'c', name: 'Partie', here: false, visit: null, level: 'closed', seen_ms: yesterday.getTime() }),
      garage({ id: 'd', name: 'Bloquée', here: false, no_direct: true, visit: null, level: 'closed' }),
    ],
  })))
  expect((await card('Fermée')).textContent).toContain('Garage fermé')
  expect((await card('Tranquille')).textContent).toContain('Personne en piste')
  expect((await card('Partie')).textContent).toContain('hier à 21:40')
  expect((await card('Bloquée')).textContent).toContain('Pas de liaison directe possible')
  expect(screen.getAllByRole('link', { name: /^Visiter/ })).toHaveLength(1)
})

test('i_choose_what_the_others_see', async () => {
  let level = 'open'
  // The app asks its own server once a second: its first answers are late.
  let late = 0
  const calls = open(state(null), {
    'GET /pc/paddock': () => [200, state(info({ mine: { team_id: 'seul', name: 'Antoine', level: late-- > 0 ? 'open' : level as 'open' } }))],
    'PATCH /api/teams/seul/garage': (body) => {
      level = (body as { level: string }).level
      late = 2
      return [200, { ok: true }]
    },
  })
  const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed')
  await waitFor(() => expect(pressed('Ouvert')).toBe('true'))
  expect(screen.getByText(/2 PC/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Discret' }))
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ level: 'timing' }))
  await waitFor(() => expect((screen.getByRole('button', { name: 'Fermé' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 3000 })
  expect([pressed('Discret'), pressed('Ouvert')]).toEqual(['true', 'false'])
  // Alone, the garage bears the driver's name.
  expect(screen.queryByLabelText('Nom du garage')).toBeNull()
})

test('the_leader_decides_for_the_team', async () => {
  localStorage.setItem('nmfs.solo', 'equipe')
  const team = state(info({ mine: { team_id: 'equipe', name: 'Équipe de Max', level: 'closed' } }))
  open(team, {}, 'member')
  expect(await screen.findByText(/Le chef de l'équipe choisit/)).toBeTruthy()
  expect(screen.getByText('Fermé')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Ouvert' })).toBeNull()
  cleanup()
  const calls = open(team, { 'PATCH /api/teams/equipe/garage': [200, { ok: true }] })
  await screen.findByRole('button', { name: 'Ouvert' })
  type('Nom du garage', 'Vortex')
  fireEvent.click(screen.getByRole('button', { name: 'Renommer' }))
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'Vortex' }))
})

test('the_code_is_shown_to_invite', async () => {
  const write = vi.fn(async () => {})
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: write } }))
  open(state(info()))
  fireEvent.click(await screen.findByRole('button', { name: 'Inviter' }))
  expect((screen.getByLabelText('Code du Paddock') as HTMLInputElement).value).toBe('PADDOCK-abc')
  fireEvent.click(screen.getByRole('button', { name: 'Copier le code' }))
  await waitFor(() => expect(write).toHaveBeenCalledWith('PADDOCK-abc'))
  cleanup()
  open(state(info({ code: '' })))
  fireEvent.click(await screen.findByRole('button', { name: 'Inviter' }))
  expect(screen.getByText(/Le code arrive/)).toBeTruthy()
})

test('leaving_is_confirmed', async () => {
  const calls = open(state(info()), { 'DELETE /pc/paddock': [200, state(null)] })
  fireEvent.click(await screen.findByRole('button', { name: 'Quitter' }))
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Quitter le Paddock' }))
  await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true))
})

test('a_problem_is_told', async () => {
  open(state(null, { problem: 'Le fichier paddock.json est illisible' }))
  expect((await screen.findByRole('alert')).textContent).toContain('paddock.json')
  cleanup()
  open(state(info()), { 'GET /pc/paddock': [500, { error: 'Panne' }] })
  expect((await screen.findByRole('alert')).textContent).toBe('Panne')
})
