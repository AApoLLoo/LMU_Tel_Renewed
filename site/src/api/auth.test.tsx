import { act, render, screen, waitFor } from '@testing-library/react'
import { AuthProvider } from './auth'
import { useAuth } from './useAuth'
import { mockFetch } from '../test/fetch'

const base = 'http://server.test'

function Probe() {
  const { user, ready, login, client } = useAuth()
  return (
    <div>
      <span data-testid="state">{ready ? (user ? `${user.username}:${user.isAdmin}` : 'anonymous') : 'loading'}</span>
      <button onClick={() => void login('max', 'motdepasse')}>login</button>
      <button onClick={() => void client.myLineups().catch(() => {})}>teams</button>
    </div>
  )
}

const renderAuth = () => render(<AuthProvider base={base}><Probe /></AuthProvider>)

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

test('login_stores_token_and_user', async () => {
  mockFetch((_m, p) =>
    p === '/api/auth/login' ? [200, { token: 'jwt', user: { username: 'max' } }] : [200, { username: 'max', is_admin: true }],
  )
  renderAuth()
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('anonymous'))
  await act(async () => screen.getByText('login').click())
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('max:true'))
  expect(localStorage.getItem('fbt.token')).toBe('jwt')
})

test('unauthorized_logs_out', async () => {
  localStorage.setItem('fbt.token', 'jwt')
  let expired = false
  mockFetch((_m, p) => (p === '/api/me' && !expired ? [200, { username: 'max', is_admin: false }] : [401, { error: 'Connexion requise' }]))
  renderAuth()
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('max:false'))
  expired = true
  await act(async () => screen.getByText('teams').click())
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('anonymous'))
  expect(localStorage.getItem('fbt.token')).toBeNull()
})

test('stale_token_cleared_at_start', async () => {
  localStorage.setItem('fbt.token', 'old')
  mockFetch(() => [401, { error: 'Connexion requise' }])
  renderAuth()
  await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('anonymous'))
  expect(localStorage.getItem('fbt.token')).toBeNull()
})
