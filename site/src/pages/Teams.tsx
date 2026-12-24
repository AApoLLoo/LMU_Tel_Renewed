import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ApiError, type Lineup } from '../api/client'
import { useAuth } from '../api/useAuth'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextField } from '../ui/Field'
import { Loading } from '../ui/Loading'

function TeamList({ teams }: { teams: Lineup[] }) {
  if (!teams.length) return <p className="text-sm text-fg-2">Aucune équipe.</p>
  return (
    <ul className="flex flex-col gap-2">
      {teams.map((t) => (
        <li key={t.id}>
          <Link to={`/equipe/${encodeURIComponent(t.id)}`} className="flex items-center justify-between gap-3 rounded-[9px] bg-ink-raised px-4 py-3 transition-colors duration-150 hover:bg-ink-hover">
            <span className="font-semibold italic text-fg-1">{t.id}</span>
            <span className="flex gap-2">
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
    await client.createTeam({ id: newId, password: newPassword || undefined })
    return newId
  })
  const join = run(async () => {
    await client.joinTeam(joinId, joinPassword || undefined)
    return joinId
  })
  const others = all.filter((t) => !mine?.some((m) => m.id === t.id))

  return (
    <div className="min-h-screen">
      <div className="enter mx-auto flex max-w-4xl flex-col gap-4 px-6 py-10">
        <div className="flex items-center justify-between gap-3">
          <h1 className="flex items-center gap-3 text-2xl font-semibold italic"><span className="fbt-mark" aria-hidden><i className="bg-[#2563eb]" /><i className="bg-fg-1" /><i className="bg-[#dc2626]" /></span>Mes équipes</h1>
          <div className="flex items-center gap-3 text-sm text-fg-2">
            <span>{user?.username}</span>
            <Button variant="ghost" onClick={logout}>Se déconnecter</Button>
          </div>
        </div>
        {notice && <Card variant="alert">{notice}</Card>}
        {error && <Card variant="alert"><span role="alert">{error}</span></Card>}
        <Card>{mine ? <TeamList teams={mine} /> : <Loading />}</Card>
        {user?.isAdmin && (
          <Card title="Toutes les équipes (admin)"><TeamList teams={others} /></Card>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Créer une équipe">
            <form className="flex flex-col gap-3" onSubmit={create}>
              <TextField label="Nom de la nouvelle équipe" value={newId} onChange={(e) => setNewId(e.target.value)} required />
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
