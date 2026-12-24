import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../api/useAuth'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextField } from '../ui/Field'
import { Modal } from '../ui/Modal'
import { useTeam } from './useTeam'

export function TeamAdmin() {
  const { id = '' } = useParams()
  const { client, user } = useAuth()
  const navigate = useNavigate()
  const { lineup, members, error: loadError, reload } = useTeam(id)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')

  const allowed = lineup?.myRole === 'leader' || user?.isAdmin === true
  if (lineup && !allowed) return <Navigate to={`/equipe/${encodeURIComponent(id)}`} replace />

  const act = (action: () => Promise<unknown>) => () => {
    setError(null)
    action().then(reload, (e: Error) => setError(e.message))
  }
  const remove = () =>
    client.deleteTeam(id).then(() => navigate('/equipes', { state: { message: `Équipe ${id} supprimée` } }), (e: Error) => setError(e.message))

  return (
    <div className="min-h-screen">
      <span className="fbt-mark" aria-hidden><i className="bg-[#2563eb]" /><i className="bg-fg-1" /><i className="bg-[#dc2626]" /></span>
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold italic text-white">{id} · Membres</h1>
          <Link className="text-sm font-bold text-slate-200 hover:underline" to={`/equipe/${encodeURIComponent(id)}`}>Tableau de bord</Link>
        </div>
        {(error ?? loadError) && <Card variant="alert"><span role="alert">{error ?? loadError}</span></Card>}
        <Card>
          <ul className="flex flex-col divide-y divide-white/10">
            {members.map((m) => (
              <li key={m.username} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="flex items-center gap-2 font-bold text-white">
                  {m.username}
                  {m.role === 'leader' && <Badge tone="info">Chef</Badge>}
                </span>
                {m.username !== user?.username && (
                  <span className="flex gap-2">
                    {m.role === 'member' ? (
                      <Button aria-label={`Nommer chef : ${m.username}`} onClick={act(() => client.setRole(id, m.username, 'leader'))}>Nommer chef</Button>
                    ) : (
                      <Button aria-label={`Repasser membre : ${m.username}`} onClick={act(() => client.setRole(id, m.username, 'member'))}>Repasser membre</Button>
                    )}
                    <Button variant="danger" aria-label={`Retirer : ${m.username}`} onClick={act(() => client.removeMember(id, m.username))}>Retirer</Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
        <Card variant="alert" title="Zone dangereuse">
          <Button variant="danger" onClick={() => setConfirming(true)}>Supprimer l'équipe</Button>
        </Card>
      </div>
      {confirming && (
        <Modal title="Supprimer l'équipe" onClose={() => setConfirming(false)}>
          <p className="mb-3 text-sm text-slate-300">Les sessions et tours enregistrés de {id} seront perdus. Tape le nom de l'équipe pour confirmer.</p>
          <div className="flex flex-col gap-3">
            <TextField label="Nom de l'équipe pour confirmer" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <Button variant="danger" disabled={typed !== id} onClick={() => void remove()}>Supprimer définitivement</Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
