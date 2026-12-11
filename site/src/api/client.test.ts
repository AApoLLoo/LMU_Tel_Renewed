import { api, ApiError } from './client'
import { mockFetch } from '../test/fetch'

const base = 'http://server.test'

afterEach(() => vi.unstubAllGlobals())

test('sends_bearer_and_parses', async () => {
  const calls = mockFetch(() => [200, [{ id: 'fbt', carCategory: 'Hypercar', myRole: 'leader' }]])
  const teams = await api({ base, token: 'jwt' }).myLineups()
  expect(teams).toEqual([{ id: 'fbt', carCategory: 'Hypercar', myRole: 'leader' }])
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
  const err = await api({ base, token: 'jwt', onUnauthorized }).joinTeam('fbt').catch((e: unknown) => e)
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
  await c.createTeam({ id: 'fbt', car_category: 'Hypercar', password: 'pw' })
  await c.joinTeam('fbt', 'pw')
  await c.setRole('fbt', 'lea', 'leader')
  await c.removeMember('fbt', 'lea')
  await c.deleteTeam('fbt')
  expect(calls.map((x) => [x.method, new URL(x.url).pathname, x.body])).toEqual([
    ['POST', '/api/teams', { id: 'fbt', car_category: 'Hypercar', password: 'pw' }],
    ['POST', '/api/teams/fbt/join', { password: 'pw' }],
    ['PATCH', '/api/teams/fbt/members/lea', { role: 'leader' }],
    ['DELETE', '/api/teams/fbt/members/lea', undefined],
    ['DELETE', '/api/teams/fbt', undefined],
  ])
})
