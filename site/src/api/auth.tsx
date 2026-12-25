// The signed-in user. The token lives in localStorage (static site on another domain than the
// server: a cookie would need a shared domain and CSRF protection); the CSP limits XSS exposure.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, SERVER_URL } from './client'
import { AuthContext, type Auth, type User } from './useAuth'

const TOKEN_KEY = 'nmfs.token'

export function AuthProvider({ base = SERVER_URL, children }: { base?: string; children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY))
  const [user, setUser] = useState<User | null>(null)
  // Nothing to check without a stored token.
  const [ready, setReady] = useState(() => localStorage.getItem(TOKEN_KEY) === null)

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY)
    setToken(null)
    setUser(null)
  }, [])

  const client = useMemo(() => api({ base, token, onUnauthorized: logout }), [base, token, logout])

  // Check the stored token once at start; a refused one is dropped.
  useEffect(() => {
    const stored = localStorage.getItem(TOKEN_KEY)
    if (!stored) return
    api({ base, token: stored, onUnauthorized: logout })
      .me()
      .then((me) => setUser({ username: me.username, isAdmin: me.is_admin }))
      .catch(() => {})
      .finally(() => setReady(true))
  }, [base, logout])

  const signIn = useCallback(
    async (session: Promise<{ token: string }>) => {
      const { token: t } = await session
      const me = await api({ base, token: t }).me()
      localStorage.setItem(TOKEN_KEY, t)
      setToken(t)
      setUser({ username: me.username, isAdmin: me.is_admin })
    },
    [base],
  )

  const value = useMemo<Auth>(
    () => ({
      user,
      token: user ? token : null,
      ready,
      login: (u, p) => signIn(api({ base, token: null }).login(u, p)),
      register: (u, p) => signIn(api({ base, token: null }).register(u, p)),
      logout,
      client,
    }),
    [user, token, ready, signIn, base, logout, client],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
