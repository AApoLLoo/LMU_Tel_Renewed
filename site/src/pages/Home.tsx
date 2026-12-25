import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../api/useAuth'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextField } from '../ui/Field'
import { HomeCircuit } from './HomeCircuit'

export function Home() {
  const { user, ready, login, register } = useAuth()
  const navigate = useNavigate()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (ready && user) return <Navigate to="/equipes" replace />

  const submit = (mode: 'login' | 'register') => async (e?: FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await (mode === 'login' ? login : register)(username, password)
      navigate('/equipes')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative isolate min-h-screen overflow-hidden">
      <HomeCircuit />
      <div className="enter mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-12 px-6 py-10 lg:flex-row lg:items-center">
        <div className="enter flex-1">
          <img src="/logo.png" alt="" width={128} height={128} className="mb-4 size-32" />
          <h1 className="text-5xl text-balance font-semibold italic text-fg-1">NMFS</h1>
          <p className="mt-1 text-xl italic text-fg-2">NoMoreFerrariStrat</p>
          <p className="mt-4 max-w-prose text-lg text-fg-2">
            Stratégie, télémétrie, classement et météo de ton équipe sur Le Mans Ultimate, en direct pour tout le stand.
          </p>
          <Button variant="secondary" className="mt-6" onClick={() => navigate('/demo')}>Lancer la démo</Button>
        </div>
        <Card title="Connexion" className="w-full p-6 lg:w-96">
          <form className="flex flex-col gap-4" onSubmit={submit('login')}>
            <TextField label="Pseudo" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
            <TextField label="Mot de passe" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            {error && <p role="alert" className="text-sm font-bold text-neg">{error}</p>}
            <Button variant="primary" type="submit" disabled={busy}>Se connecter</Button>
            <Button variant="ghost" disabled={busy} onClick={() => void submit('register')()}>Créer un compte</Button>
          </form>
        </Card>
      </div>
    </div>
  )
}
