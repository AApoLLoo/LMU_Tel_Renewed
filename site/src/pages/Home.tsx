import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../api/useAuth'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextField } from '../ui/Field'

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
    <div className="min-h-screen">
      <span className="fbt-mark" aria-hidden><i className="bg-[#2563eb]" /><i className="bg-fg-1" /><i className="bg-[#dc2626]" /></span>
      <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-10 lg:flex-row lg:items-start">
        <div className="flex-1">
          <img src="/logo.svg" alt="" width={72} height={72} className="mb-4" />
          <h1 className="text-4xl font-semibold italic tracking-tight text-white">Stratégie de course</h1>
          <p className="mt-3 text-slate-300">
            Relais, carburant, énergie, classement et météo de ton équipe sur Le Mans Ultimate, en direct pour tout le stand.
          </p>
          <Button variant="secondary" className="mt-6" onClick={() => navigate('/demo')}>Lancer la démo</Button>
        </div>
        <Card title="Connexion" className="w-full lg:w-96">
          <form className="flex flex-col gap-3" onSubmit={submit('login')}>
            <TextField label="Pseudo" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
            <TextField label="Mot de passe" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            {error && <p role="alert" className="text-sm font-bold text-red-300">{error}</p>}
            <Button variant="primary" type="submit" disabled={busy}>Se connecter</Button>
            <Button variant="ghost" disabled={busy} onClick={() => void submit('register')()}>Créer un compte</Button>
          </form>
        </Card>
      </div>
    </div>
  )
}
