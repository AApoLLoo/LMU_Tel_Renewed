import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { MyGarage, PaddockState, SetupFile } from '../protocol'
import { renderApp, server, type, where, type Routes } from '../test/app'
import { garage, info, live as racing, mine, seal, state } from '../test/paddock'

const live = racing({ in_pits: true, yellow: true, best_lap_s: 230.215 })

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

test('a_garage_says_that_its_plan_is_sealed', async () => {
  open(state(info({ garages: [garage({ seal: seal({ lap: 4 }) }), garage({ id: 'l', name: 'Léa', seal: seal({ lap: 4, opened: true, plan: { stops: [9], laps: 12 } }) }), garage({ id: 'z', name: 'Zoé' })] })))
  expect((await card('Vortex')).textContent).toContain('Plan sous scellés depuis le tour 4')
  expect(within(await card('Léa')).getByRole('link', { name: 'Plan ouvert' }).getAttribute('href')).toBe('/paddock/plans')
  expect((await card('Zoé')).textContent).not.toContain('Plan')
  expect(screen.getByRole('link', { name: 'Plans' }).getAttribute('href')).toBe('/paddock/plans')
})

const people = [{ id: 'pc-lea', name: 'Léa', here: true, seen_ms: 0 }, { id: 'pc-max', name: 'Max', here: false, seen_ms: Date.now() }]
const newCode = (calls: ReturnType<typeof open>) => calls.filter((c) => c.method === 'POST').map((c) => [new URL(c.url).pathname, c.body])

test('someone_is_put_out_once_confirmed', async () => {
  const calls = open(state(info({ people })), { 'POST /pc/paddock/code': [200, state(info({ people: [people[1]!] }))] })
  fireEvent.click(await screen.findByRole('button', { name: 'Membres' }))
  expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual([expect.stringMatching(/^LéaIci/), expect.stringMatching(/^MaxVu aujourd'hui/)])
  fireEvent.click(screen.getByRole('button', { name: 'Retirer Léa' }))
  expect(screen.getByRole('dialog').textContent).toContain('Retirer Léa ?')
  expect(newCode(calls)).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Retirer' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(newCode(calls)).toEqual([['/pc/paddock/code', { out: 'pc-lea' }]])
})

test('the_code_changes_and_everybody_stays', async () => {
  const calls = open(state(info({ people })), { 'POST /pc/paddock/code': [422, { error: 'Impossible de garder le code' }] })
  fireEvent.click(await screen.findByRole('button', { name: 'Membres' }))
  fireEvent.click(screen.getByRole('button', { name: 'Changer le code' }))
  fireEvent.click(screen.getByRole('button', { name: 'Changer le code' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Impossible de garder le code')
  expect(newCode(calls)).toEqual([['/pc/paddock/code', { out: null }]])
})

test('who_is_put_out_is_told', async () => {
  open(state(info({ removed: true })))
  expect((await screen.findByRole('alert')).textContent).toContain('Tu as été retiré de ce Paddock')
})

test('nothing_to_visit_is_said', async () => {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(21, 40, 0)
  open(state(info({
    garages: [
      garage({ id: 'a', name: 'Fermée', level: 'closed', visit: null }),
      garage({ id: 'b', name: 'Tranquille', relayed: true }),
      garage({ id: 'c', name: 'Partie', here: false, visit: null, level: 'closed', seen_ms: yesterday.getTime() }),
      garage({ id: 'd', name: 'Bloquée', here: false, no_direct: true, visit: null, level: 'closed' }),
    ],
  })))
  expect((await card('Fermée')).textContent).toContain('Garage fermé')
  expect((await card('Tranquille')).textContent).toContain('Personne en piste')
  expect((await card('Tranquille')).textContent).toContain('par relais')
  expect((await card('Fermée')).textContent).not.toContain('par relais')
  expect((await card('Partie')).textContent).toContain('hier à 21:40')
  expect((await card('Bloquée')).textContent).toContain('Relais de secours')
  expect(screen.getAllByRole('link', { name: /^Visiter/ })).toHaveLength(1)
})

test('i_choose_what_the_others_see', async () => {
  let level = 'open'
  // The app asks its own server once a second: its first answers are late.
  let late = 0
  const calls = open(state(null), {
    'GET /pc/paddock': () => [200, state(info({ mine: mine({ level: late-- > 0 ? 'open' : level as 'open' }) }))],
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
  type('Nom du garage', 'Antoine Racing')
  fireEvent.click(screen.getByRole('button', { name: 'Renommer' }))
  await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').at(-1)?.body).toEqual({ name: 'Antoine Racing' }))
})

test('the_leader_decides_for_the_team', async () => {
  localStorage.setItem('nmfs.solo', 'equipe')
  const team = state(info({ mine: mine({ team_id: 'equipe', name: 'Équipe de Max', level: 'closed' }) }))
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

const file = (track: string, name: string): SetupFile => ({ id: `${track}/${name}.svm`, track, name })
const button = (name: string | RegExp) => screen.getByRole('button', { name })

test('i_tick_the_setups_i_show', async () => {
  let now = mine({ offered: ['Monza/course.svm'] })
  const calls = open(state(null), {
    'GET /pc/paddock': () => [200, state(info({ mine: now }))],
    'GET /pc/paddock/setups': [200, [file('Monza', 'course'), file('Spa', 'pluie')]],
    'PUT /pc/paddock/setups': (body) => {
      now = { ...now, ...(body as Partial<MyGarage>) }
      return [200, state(info({ mine: now }))]
    },
  })
  const asked = () => calls.filter((c) => c.method === 'PUT').at(-1)?.body
  const values = (await screen.findByLabelText('Montrer les réglages de ma voiture')) as HTMLInputElement
  expect(values.checked).toBe(false)
  fireEvent.click(values)
  await waitFor(() => expect(asked()).toEqual({ show_setup: true, offered: ['Monza/course.svm'] }))
  await waitFor(() => expect(values.checked).toBe(true))

  fireEvent.click(button('Proposer des setups (1)'))
  const box = async (name: RegExp) => (await screen.findByRole('checkbox', { name })) as HTMLInputElement
  expect([(await box(/course/)).checked, (await box(/pluie/)).checked]).toEqual([true, false])
  fireEvent.click(await box(/pluie/))
  fireEvent.click(await box(/course/))
  fireEvent.click(button('Valider'))
  await waitFor(() => expect(asked()).toEqual({ show_setup: true, offered: ['Spa/pluie.svm'] }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

test('at_most_twenty_setups', async () => {
  const all = Array.from({ length: 21 }, (_, n) => file('Spa', `s${n}`))
  open(state(info({ mine: mine({ offered: all.slice(1).map((s) => s.id) }) })), { 'GET /pc/paddock/setups': [200, all] })
  await screen.findByLabelText('Montrer les réglages de ma voiture')
  fireEvent.click(button('Proposer des setups (20)'))
  const first = (await screen.findByRole('checkbox', { name: /^s0 / })) as HTMLInputElement
  expect(first.disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: /^s7 / }))
  expect(first.disabled).toBe(false)
})

test('without_the_game_there_is_no_setup', async () => {
  open(state(info()), { 'GET /pc/paddock/setups': [200, null] })
  await screen.findByLabelText('Montrer les réglages de ma voiture')
  fireEvent.click(button('Proposer des setups'))
  expect(await screen.findByText(/Le Mans Ultimate est introuvable/)).toBeTruthy()
  cleanup()
  // The setup of a team's car is never shown.
  localStorage.setItem('nmfs.solo', 'equipe')
  open(state(info({ mine: mine({ team_id: 'equipe', name: 'Équipe de Max' }) })))
  await screen.findByRole('button', { name: 'Ouvert' })
  expect(screen.queryByLabelText('Montrer les réglages de ma voiture')).toBeNull()
  expect(screen.queryByRole('button', { name: /Proposer/ })).toBeNull()
})

test('a_setup_is_saved_from_another_garage', async () => {
  let answer: [number, unknown] = [200, { name: 'course (Vortex)' }]
  const calls = open(state(info({ garages: [garage({ setups: 2 }), garage({ id: 'x', name: 'Léa' })] })), {
    'GET /pc/garages/v/setups': [200, [file('Monza', 'course'), file('Spa', 'pluie')]],
    'PUT /pc/garages/v/setup': () => answer,
  })
  expect(within(await card('Léa')).queryByRole('button', { name: /^Setups/ })).toBeNull()
  fireEvent.click(within(await card('Vortex')).getByRole('button', { name: 'Setups de Vortex (2)' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer course' }))
  expect((await screen.findByRole('status')).textContent).toContain('course (Vortex)')
  expect(calls.find((c) => c.method === 'PUT')?.body).toEqual(file('Monza', 'course'))
  answer = [422, { error: 'Le Mans Ultimate est introuvable sur ce PC' }]
  fireEvent.click(button('Enregistrer pluie'))
  expect((await screen.findByRole('alert')).textContent).toContain('introuvable')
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
