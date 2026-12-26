import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { base, renderApp, server, type, where, type Routes } from '../test/app'

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

test('login_then_team_list', async () => {
  server({
    'POST /api/auth/login': [200, { token: 'jwt', user: { username: 'max' } }],
    'GET /api/my-lineups': [200, [{ id: 'nmfs-hyper', myRole: 'leader' }]],
  })
  renderApp('/')
  type('Pseudo', 'max')
  type('Mot de passe', 'motdepasse')
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))
  await waitFor(() => expect(where()).toBe('/equipes'))
  expect(await screen.findByText('nmfs-hyper')).toBeTruthy()
})

test('create_team_then_open', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  const calls = server({
    'GET /api/my-lineups': [200, [{ id: 'nouvelle', myRole: 'leader' }]],
    'POST /api/teams': [200, { id: 'nouvelle' }],
    'GET /api/teams/nouvelle/members': [200, [{ username: 'max', role: 'leader' }]],
  })
  const sockets = renderApp('/equipes')
  await screen.findByRole('button', { name: 'Créer' })
  type('Nom de la nouvelle équipe', 'nouvelle')
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  await waitFor(() => expect(where()).toBe('/equipe/nouvelle'))
  expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ id: 'nouvelle' })
  await waitFor(() => expect(sockets.sockets).toHaveLength(1))
  act(() => sockets.sockets[0]!.open())
  expect(sockets.sockets[0]!.sent[0]).toMatchObject({ t: 'hello', token: 'jwt', team_id: 'nouvelle' })
  expect(sockets.sockets[0]!.url).not.toContain('jwt')
})

test('join_asks_password_when_required', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  const calls = server({
    'GET /api/my-lineups': [200, []],
    'POST /api/teams/privee/join': (body) =>
      (body as { password?: string }).password === 'secret'
        ? [200, { ok: true }]
        : [401, { error: "Mot de passe d'équipe requis", require_password: true }],
    'GET /api/teams/privee/members': [200, []],
  })
  renderApp('/equipes')
  await screen.findByRole('button', { name: 'Rejoindre' })
  type("Nom de l'équipe à rejoindre", 'privee')
  fireEvent.click(screen.getByRole('button', { name: 'Rejoindre' }))
  expect(await screen.findByText("Mot de passe d'équipe requis")).toBeTruthy()
  type("Mot de passe de l'équipe", 'secret')
  fireEvent.click(screen.getByRole('button', { name: 'Rejoindre' }))
  await waitFor(() => expect(where()).toBe('/equipe/privee'))
  expect(calls.filter((c) => c.url.endsWith('/join')).map((c) => c.body)).toEqual([{}, { password: 'secret' }])
})

test('admin_sees_all_teams', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  server(
    {
      'GET /api/my-lineups': [200, []],
      'GET /api/teams': [200, [{ id: 'autre-equipe', myRole: null }]],
    },
    { username: 'admin', is_admin: true },
  )
  renderApp('/equipes')
  expect(await screen.findByText('autre-equipe')).toBeTruthy()
})

test('members_page_hidden_for_member', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  server({
    'GET /api/my-lineups': [200, [{ id: 'nmfs', myRole: 'member' }]],
    'GET /api/teams/nmfs/members': [200, [{ username: 'lea', role: 'leader' }, { username: 'max', role: 'member' }]],
  })
  renderApp('/equipe/nmfs')
  await screen.findByRole('tab', { name: 'Direct' })
  expect(screen.queryByRole('link', { name: 'Membres' })).toBeNull()
})

test('leader_manages_members', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  const calls = server({
    'GET /api/my-lineups': [200, [{ id: 'nmfs', myRole: 'leader' }]],
    'GET /api/teams/nmfs/members': [200, [{ username: 'max', role: 'leader' }, { username: 'lea', role: 'member' }]],
    'PATCH /api/teams/nmfs/members/lea': [200, { ok: true }],
    'DELETE /api/teams/nmfs': [200, { ok: true }],
  })
  renderApp('/equipe/nmfs/membres')
  fireEvent.click(await screen.findByRole('button', { name: 'Nommer chef : lea' }))
  await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
  expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ role: 'leader' })
  fireEvent.click(screen.getByRole('button', { name: "Supprimer l'équipe" }))
  const confirm = screen.getByRole('button', { name: 'Supprimer définitivement' }) as HTMLButtonElement
  expect(confirm.disabled).toBe(true)
  type("Nom de l'équipe pour confirmer", 'nmfs')
  expect(confirm.disabled).toBe(false)
  fireEvent.click(confirm)
  await waitFor(() => expect(where()).toBe('/equipes'))
  expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/api/teams/nmfs'))).toBe(true)
})

test('saved_strategies_live_in_the_app_only', async () => {
  const routes: Routes = {
    'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]],
    'GET /api/teams/seul/members': [200, [{ username: 'max', role: 'leader' }]],
    'GET /pc/strategies': [200, [{ name: 'Monza 6 h', track: 'Monza', saved_at_ms: 0, plan: {} }]],
    'DELETE /pc/strategies': [200, []],
  }
  const openTab = async () => {
    localStorage.setItem('nmfs.token', 'jwt')
    renderApp('/equipe/seul')
    fireEvent.click(await screen.findByRole('tab', { name: 'Stratégie' }))
    await screen.findByRole('button', { name: 'Réglages de course' })
  }
  const calls = server(routes)
  await openTab()
  // The site of an online server: this PC's files are out of reach.
  expect(screen.queryByRole('button', { name: 'Mes stratégies' })).toBeNull()
  cleanup()
  localStorage.setItem('nmfs.solo', 'equipe')
  await openTab()
  fireEvent.click(screen.getByRole('button', { name: 'Mes stratégies' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Supprimer Monza 6 h' }))
  fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }))
  await waitFor(() => expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: `${base}/pc/strategies?name=Monza%206%20h` }))
})

test('not_member_goes_back_to_teams', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  server({ 'GET /api/my-lineups': [200, [{ id: 'nmfs', myRole: 'member' }]], 'GET /api/teams/nmfs/members': [200, []] })
  const sockets = renderApp('/equipe/nmfs')
  await waitFor(() => expect(sockets.sockets).toHaveLength(1))
  act(() => {
    sockets.sockets[0]!.open()
    sockets.sockets[0]!.receive({ t: 'rejected', reason: 'not_member', message: "Tu n'es plus membre de cette équipe" })
  })
  await waitFor(() => expect(where()).toBe('/equipes'))
  expect(await screen.findByText("Tu n'es plus membre de cette équipe")).toBeTruthy()
})

test('bad_token_logs_out', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  server({ 'GET /api/my-lineups': [200, [{ id: 'nmfs', myRole: 'member' }]], 'GET /api/teams/nmfs/members': [200, []] })
  const sockets = renderApp('/equipe/nmfs')
  await waitFor(() => expect(sockets.sockets).toHaveLength(1))
  act(() => sockets.sockets[0]!.receive({ t: 'rejected', reason: 'bad_token', message: 'Session expirée' }))
  await waitFor(() => expect(where()).toBe('/'))
  expect(localStorage.getItem('nmfs.token')).toBeNull()
})

test('demo_runs_without_account', async () => {
  const calls = server({})
  renderApp('/')
  fireEvent.click(screen.getByRole('button', { name: 'Lancer la démo' }))
  await waitFor(() => expect(where()).toBe('/demo'))
  expect(await screen.findByText(/Demo Circuit/)).toBeTruthy()
  expect(screen.getAllByText(/demo-martin/).length).toBeGreaterThan(0)
  expect(calls.filter((c) => c.auth !== null)).toEqual([])
})

test('solo_hides_teams_and_members_links', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  server({
    'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]],
    'GET /api/teams/seul/members': [200, [{ username: 'pilote', role: 'leader' }]],
  })
  renderApp('/equipe/seul')
  // Online, the leader has both links.
  expect(await screen.findByRole('link', { name: 'Membres' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Équipes' })).toBeTruthy()
  cleanup()

  localStorage.setItem('nmfs.solo', '1')
  const calls = server({
    'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]],
    'GET /api/teams/seul/members': [200, [{ username: 'pilote', role: 'leader' }]],
  })
  renderApp('/equipe/seul')
  await waitFor(() => expect(calls.some((c) => c.url.endsWith('/api/teams/seul/members'))).toBe(true))
  await act(async () => {})
  expect(screen.queryByRole('link', { name: 'Membres' })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Équipes' })).toBeNull()
  expect(screen.getByRole('tab', { name: 'Stratégie' })).toBeTruthy()
})

test('training_tab_talks_to_the_server', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  localStorage.setItem('nmfs.solo', '1')
  const session = { id: 'seul_PRACTICE_1', kind: 'practice', track: 'Spa', started_at_ms: 0, laps: 0 }
  const run = { session_id: session.id, first_lap: 4, vehicle: 'NMFS #59', class: 'GT3', compound: 'Medium', fuel_l: 50, wetness: 0, setup: [], left_s: 60, name: 'Base', note: '', test_id: null }
  const planned = (state: string) => [{ id: 7, goal: 'pace', name: 'Rythme', laps: 5, state }]
  const calls = server({
    'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]],
    'GET /api/teams/seul/members': [200, [{ username: 'pilote', role: 'leader' }]],
    'GET /api/teams/seul/sessions': [200, [session]],
    'GET /api/teams/seul/tests': [200, planned('todo')],
    'POST /api/teams/seul/tests': [201, planned('todo')],
    'PATCH /api/tests/7': [200, planned('active')],
    'DELETE /api/tests/7': [200, []],
    'GET /api/sessions/seul_PRACTICE_1/training': [200, { laps: [], runs: [run] }],
    'PATCH /api/sessions/seul_PRACTICE_1/runs/4': [200, { ok: true }],
  })
  const sent = (method: string) => calls.filter((c) => c.method === method).map((c) => [new URL(c.url).pathname, c.body])
  renderApp('/equipe/seul')
  // No car on track: the last session recorded.
  const name = await screen.findByLabelText('Nom de la série 1')
  fireEvent.focus(name)
  type('Nom de la série 1', 'Base 2')
  fireEvent.blur(name)
  await waitFor(() => expect(sent('PATCH')).toEqual([['/api/sessions/seul_PRACTICE_1/runs/4', { name: 'Base 2' }]]))
  fireEvent.click(screen.getByRole('button', { name: "Choisir l'essai Rythme" }))
  await waitFor(() => expect(sent('PATCH')[1]).toEqual(['/api/tests/7', { state: 'active' }]))
  fireEvent.click(screen.getByRole('button', { name: "Ajouter l'essai" }))
  await waitFor(() => expect(sent('POST')).toEqual([['/api/teams/seul/tests', { goal: 'pace', name: 'Rythme', laps: 5 }]]))
  fireEvent.click(screen.getByRole('button', { name: "Supprimer l'essai Rythme" }))
  await waitFor(() => expect(sent('DELETE')).toEqual([['/api/tests/7', undefined]]))
})

test('each_place_offers_what_it_can_do', async () => {
  localStorage.setItem('nmfs.token', 'jwt')
  const parts = async (solo: string | null) => {
    if (solo) localStorage.setItem('nmfs.solo', solo)
    else localStorage.removeItem('nmfs.solo')
    const calls = server({
      'GET /api/my-lineups': [200, [{ id: 'nmfs', myRole: 'leader' }]], 'GET /api/teams/nmfs/members': [200, [{ username: 'max', role: 'leader' }]],
      'GET /api/teams/nmfs/storage': [200, { file_bytes: 1_500_000, sessions: [{ id: 'old', kind: 'race', track: 'Spa', started_at_ms: 0, laps: 3, bytes: 90_000 }] }],
      'DELETE /api/sessions/old': [200, { ok: true }], 'POST /api/teams/nmfs/storage/trim': [200, { file_bytes: 100_000, sessions: [] }],
    })
    renderApp('/equipe/nmfs')
    const names = async (tab: string, group: string) => {
      fireEvent.click(await screen.findByRole('tab', { name: tab }))
      return within(await screen.findByRole('group', { name: group })).getAllByRole('button').map((b) => b.textContent)
    }
    return { calls, setup: await names('Setup', 'Parties du setup'), training: await names('Entraînement', "Parties de l'entraînement") }
  }
  const alone = await parts('1')
  expect([alone.setup, alone.training]).toEqual([['Ma voiture', 'Mes setups', 'Créer un setup'], ['Séries', 'Tour idéal', 'Progrès', 'Mes données']])
  // A session erased, the file is packed again.
  fireEvent.click(screen.getByRole('button', { name: 'Mes données' }))
  fireEvent.click(await screen.findByRole('button', { name: /^Effacer Course, Spa/ }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Effacer' }))
  expect(await screen.findByText('Aucune séance enregistrée.')).toBeTruthy()
  expect(alone.calls.filter((c) => c.method !== 'GET').map((c) => [c.method, new URL(c.url).pathname, c.body])).toEqual([['DELETE', '/api/sessions/old', undefined], ['POST', '/api/teams/nmfs/storage/trim', { before_ms: 0 }]])
  cleanup()
  // In a team race, the data is on several PCs; in a browser, the game is elsewhere.
  const team = await parts('equipe')
  expect([team.setup, team.training]).toEqual([['Ma voiture', 'Mes setups', 'Créer un setup'], ['Séries', 'Tour idéal', 'Progrès']])
  cleanup()
  const browser = await parts(null)
  expect([browser.setup, browser.training]).toEqual([['Ma voiture', 'Mes setups'], ['Séries', 'Tour idéal', 'Progrès']])
}, 20_000)
