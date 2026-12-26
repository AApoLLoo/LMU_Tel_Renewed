import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './api/auth'
import { useAuth } from './api/useAuth'
import type { WebSocketLike } from './live/connection'
import { Home } from './pages/Home'
import { Loading } from './ui/Loading'

// Each page past the home one loads on demand, to keep the first download small.
const Calendar = lazy(() => import('./pages/Calendar').then((m) => ({ default: m.Calendar })))
const Challenge = lazy(() => import('./pages/Challenge').then((m) => ({ default: m.Challenge })))
const Challenges = lazy(() => import('./pages/Challenges').then((m) => ({ default: m.Challenges })))
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })))
const Duel = lazy(() => import('./pages/Duel').then((m) => ({ default: m.Duel })))
const Demo = lazy(() => import('./pages/Demo').then((m) => ({ default: m.Demo })))
const Paddock = lazy(() => import('./pages/Paddock').then((m) => ({ default: m.Paddock })))
const Plans = lazy(() => import('./pages/Plans').then((m) => ({ default: m.Plans })))
const TeamAdmin = lazy(() => import('./pages/TeamAdmin').then((m) => ({ default: m.TeamAdmin })))
const Teams = lazy(() => import('./pages/Teams').then((m) => ({ default: m.Teams })))
const PaddockWall = lazy(() => import('./pages/Wall').then((m) => ({ default: m.PaddockWall })))
const Visit = lazy(() => import('./pages/Visit').then((m) => ({ default: m.Visit })))

const loading = <Loading className="p-6" />

function SignedIn({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth()
  if (!ready) return loading
  return user ? children : <Navigate to="/" replace />
}

export function AppRoutes({ makeSocket }: { makeSocket?: (url: string) => WebSocketLike }) {
  return (
    <Suspense fallback={loading}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/demo" element={<Demo />} />
        <Route path="/equipes" element={<SignedIn><Teams /></SignedIn>} />
        <Route path="/equipe/:id" element={<SignedIn><Dashboard makeSocket={makeSocket} /></SignedIn>} />
        <Route path="/equipe/:id/membres" element={<SignedIn><TeamAdmin /></SignedIn>} />
        <Route path="/paddock" element={<SignedIn><Paddock makeSocket={makeSocket} /></SignedIn>} />
        <Route path="/paddock/mur" element={<SignedIn><PaddockWall makeSocket={makeSocket} /></SignedIn>} />
        <Route path="/paddock/calendrier" element={<SignedIn><Calendar /></SignedIn>} />
        <Route path="/paddock/plans" element={<SignedIn><Plans /></SignedIn>} />
        <Route path="/paddock/defis" element={<SignedIn><Challenges /></SignedIn>} />
        <Route path="/paddock/defis/:id" element={<SignedIn><Challenge /></SignedIn>} />
        <Route path="/paddock/duel/:garage" element={<SignedIn><Duel makeSocket={makeSocket} /></SignedIn>} />
        <Route path="/paddock/:garage" element={<SignedIn><Visit makeSocket={makeSocket} /></SignedIn>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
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
