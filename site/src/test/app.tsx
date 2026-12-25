import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { AuthProvider } from '../api/auth'
import { AppRoutes } from '../App'
import { mockFetch, type Call } from './fetch'
import { socketFactory } from './socket'

export const base = 'http://server.test'

// eslint-disable-next-line react-refresh/only-export-components -- only tests load this file
function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>
}

/** The whole site, opened at `path`. */
export function renderApp(path: string, sockets = socketFactory()) {
  render(
    <AuthProvider base={base}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes makeSocket={sockets.make} />
        <Where />
      </MemoryRouter>
    </AuthProvider>,
  )
  return sockets
}

export const where = () => screen.getByTestId('where').textContent
export const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

export type Routes = Record<string, [number, unknown] | ((body: unknown) => [number, unknown])>
export function server(routes: Routes, me = { username: 'max', is_admin: false }): Call[] {
  return mockFetch((method, path, body) => {
    const r = routes[`${method} ${path}`] ?? (path === '/api/me' ? [200, me] : [404, { error: 'introuvable' }])
    return typeof r === 'function' ? r(body) : r
  })
}
