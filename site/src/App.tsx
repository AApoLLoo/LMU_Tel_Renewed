import type { ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './api/auth'
import { useAuth } from './api/useAuth'
import type { WebSocketLike } from './live/connection'
import { Dashboard } from './pages/Dashboard'
import { Demo } from './pages/Demo'
import { Home } from './pages/Home'
import { TeamAdmin } from './pages/TeamAdmin'
import { Teams } from './pages/Teams'

function SignedIn({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth()
  if (!ready) return <div className="p-6 text-slate-300">Chargement…</div>
  return user ? children : <Navigate to="/" replace />
}

export function AppRoutes({ makeSocket }: { makeSocket?: (url: string) => WebSocketLike }) {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/demo" element={<Demo />} />
      <Route path="/equipes" element={<SignedIn><Teams /></SignedIn>} />
      <Route path="/equipe/:id" element={<SignedIn><Dashboard makeSocket={makeSocket} /></SignedIn>} />
      <Route path="/equipe/:id/membres" element={<SignedIn><TeamAdmin /></SignedIn>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  )
}
