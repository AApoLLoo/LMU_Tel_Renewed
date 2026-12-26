import { api, ApiError, serverUrl } from './client'
import { mockFetch } from '../test/fetch'

const base = 'http://server.test'

afterEach(() => vi.unstubAllGlobals())

test('server_address_of_each_build', () => {
  const page = 'http://127.0.0.1:47800'
  expect(serverUrl(undefined, page)).toBe('http://127.0.0.1:8080')
  expect(serverUrl('https://api.exemple.fr/', page)).toBe('https://api.exemple.fr')
  expect(serverUrl('same-origin', page)).toBe(page)
})

test('sends_bearer_and_parses', async () => {
  const calls = mockFetch(() => [200, [{ id: 'nmfs', myRole: 'leader' }]])
  const teams = await api({ base, token: 'jwt' }).myLineups()
  expect(teams).toEqual([{ id: 'nmfs', myRole: 'leader' }])
  expect(calls[0]).toMatchObject({ method: 'GET', url: `${base}/api/my-lineups`, auth: 'Bearer jwt' })
})

test('server_error_text_is_shown', async () => {
  mockFetch(() => [409, { error: 'Ce pseudo est déjà pris' }])
  const err = await api({ base, token: null }).register('max', 'motdepasse').catch((e: unknown) => e)
  expect(err).toBeInstanceOf(ApiError)
  expect(err).toMatchObject({ status: 409, message: 'Ce pseudo est déjà pris', requirePassword: false })
})

test('join_needs_password_flag', async () => {
  mockFetch(() => [401, { error: "Mot de passe d'équipe requis", require_password: true }])
  const onUnauthorized = vi.fn()
  const err = await api({ base, token: 'jwt', onUnauthorized }).joinTeam('nmfs').catch((e: unknown) => e)
  expect(err).toMatchObject({ status: 401, requirePassword: true })
  expect(onUnauthorized).not.toHaveBeenCalled()
})

test('unauthorized_calls_handler', async () => {
  mockFetch(() => [401, { error: 'Connexion requise' }])
  const onUnauthorized = vi.fn()
  await api({ base, token: 'jwt', onUnauthorized }).myLineups().catch(() => {})
  expect(onUnauthorized).toHaveBeenCalledOnce()
})

test('network_error_status_0', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  const err = await api({ base, token: null }).login('max', 'x').catch((e: unknown) => e)
  expect(err).toMatchObject({ status: 0, message: 'Serveur injoignable' })
})

test('bodies_match_server', async () => {
  const calls = mockFetch(() => [200, { ok: true }])
  const c = api({ base, token: 'jwt' })
  await c.createTeam({ id: 'nmfs', password: 'pw' })
  await c.joinTeam('nmfs', 'pw')
  await c.setRole('nmfs', 'lea', 'leader')
  await c.removeMember('nmfs', 'lea')
  await c.deleteTeam('nmfs')
  expect(calls.map((x) => [x.method, new URL(x.url).pathname, x.body])).toEqual([
    ['POST', '/api/teams', { id: 'nmfs', password: 'pw' }],
    ['POST', '/api/teams/nmfs/join', { password: 'pw' }],
    ['PATCH', '/api/teams/nmfs/members/lea', { role: 'leader' }],
    ['DELETE', '/api/teams/nmfs/members/lea', undefined],
    ['DELETE', '/api/teams/nmfs', undefined],
  ])
})

test('a_file_goes_as_it_is', async () => {
  const calls = mockFetch(() => [200, { name: 'Spa 2.csv' }])
  const data = new Blob(['a;b'])
  expect(await api({ base, token: 'jwt' }).keepFile('Spa 24 h.csv', data)).toEqual({ name: 'Spa 2.csv' })
  expect(calls[0]).toMatchObject({ method: 'PUT', url: `${base}/pc/downloads/Spa%2024%20h.csv` })
  expect(calls[0]!.body).toBe(data)
})
