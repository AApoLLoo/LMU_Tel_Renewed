import { createContext, useContext } from 'react'
import type { Api } from './client'

export interface User { username: string; isAdmin: boolean }

export interface Auth {
  user: User | null
  token: string | null
  /** The stored token has been checked (or there was none). */
  ready: boolean
  login(username: string, password: string): Promise<void>
  register(username: string, password: string): Promise<void>
  logout(): void
  client: Api
}

export const AuthContext = createContext<Auth | null>(null)

export function useAuth(): Auth {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuth outside AuthProvider')
  return auth
}
