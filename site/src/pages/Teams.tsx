import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ApiError, type Lineup } from '../api/client'
import { useAuth } from '../api/useAuth'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { SelectField, TextField } from '../ui/Field'

const CATEGORIES = ['Hypercar', 'LMP2', 'LMP3', 'LMGT3']

function TeamList({ teams }: { teams: Lineup[] }) {
  if (!teams.length) return <p className="text-sm text-slate-300">Aucune équipe.</p>
  return (
    <ul className="flex flex-col gap-2">
      {teams.map((t) => (
        <li key={t.id}>
          <Link to={`/equipe/${encodeURIComponent(t.id)}`} className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-slate-900/60 px-4 py-3 hover:border-blue-400">
            <span className="font-bold uppercase italic text-white">{t.id}</span>
            <span className="flex gap-2">
              <Badge>{t.carCategory}</Badge>
              {t.myRole === 'leader' && <Badge tone="info">Chef</Badge>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function Teams() {
  const { user, client, logout } = useAuth()
  const navigate = useNavigate()
  const notice = (useLocation().state as { message?: string } | null)?.message
  const [mine, setMine] = useState<Lineup[] | null>(null)
  const [all, setAll] = useState<Lineup[]>([])
  const [error, setError] = useState<string | null>(null)
  const [newId, setNewId] = useState('')
  const [category, setCategory] = useState(CATEGORIES[0]!)
  const [newPassword, setNewPassword] = useState('')
  const [joinId, setJoinId] = useState('')
  const [joinPassword, setJoinPassword] = useState('')
  const [needsPassword, setNeedsPassword] = useState(false)

  useEffect(() => {
    client.myLineups().then(setMine).catch((e: Error) => setError(e.message))
    if (user?.isAdmin) client.allTeams().then(setAll).catch((e: Error) => setError(e.message))
  }, [client, user?.isAdmin])

  const run = (action: () => Promise<string>) => async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    try {
      navigate(`/equipe/${encodeURIComponent(await action())}`)
    } catch (err) {
      if (err instanceof ApiError && err.requirePassword) setNeedsPassword(true)
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const create = run(async () => {
    await client.createTeam({ id: newId, car_category: category, password: newPassword || undefined })
    return newId
  })
  const join = run(async () => {
    await client.joinTeam(joinId, joinPassword || undefined)
    return joinId
  })
  const others = all.filter((t) => !mine?.some((m) => m.id === t.id))

  return (
    <div className="min-h-screen">
      <div className="fbt-band" />
      <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold uppercase italic text-white">Mes équipes</h1>
          <div className="flex items-center gap-3 text-sm text-slate-300">
            <span>{user?.username}</span>
            <Button variant="ghost" onClick={logout}>Se déconnecter</Button>
          </div>
        </div>
        {notice && <Card variant="alert">{notice}</Card>}
        {error && <Card variant="alert"><span role="alert">{error}</span></Card>}
        <Card>{mine ? <TeamList teams={mine} /> : <p className="text-sm text-slate-300">Chargement…</p>}</Card>
        {user?.isAdmin && (
          <Card title="Toutes les équipes (admin)"><TeamList teams={others} /></Card>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Créer une équipe">
            <form className="flex flex-col gap-3" onSubmit={create}>
              <TextField label="Nom de la nouvelle équipe" value={newId} onChange={(e) => setNewId(e.target.value)} required />
              <SelectField label="Catégorie" value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
              </SelectField>
              <TextField label="Mot de passe (facultatif)" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              <Button variant="primary" type="submit">Créer</Button>
            </form>
          </Card>
          <Card title="Rejoindre une équipe">
            <form className="flex flex-col gap-3" onSubmit={join}>
              <TextField label="Nom de l'équipe à rejoindre" value={joinId} onChange={(e) => setJoinId(e.target.value)} required />
              {needsPassword && (
                <TextField label="Mot de passe de l'équipe" type="password" value={joinPassword} onChange={(e) => setJoinPassword(e.target.value)} required />
              )}
              <Button variant="primary" type="submit">Rejoindre</Button>
            </form>
          </Card>
        </div>
      </div>
    </div>
  )
}
