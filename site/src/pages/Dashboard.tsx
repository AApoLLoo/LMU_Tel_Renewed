import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { SERVER_URL } from '../api/client'
import { useAuth } from '../api/useAuth'
import { DashboardShell } from '../dashboard/DashboardShell'
import type { DashboardValue } from '../dashboard/context'
import { connectLive, type Connection, type WebSocketLike } from '../live/connection'
import { createLiveStore } from '../live/store'
import type { RacePlan } from '../strategy/plan'
import { loadSessionTrack } from '../views/map/track'
import { useTeam } from './useTeam'

const siteSocketUrl = (base: string) => `${base.replace(/^http/, 'ws')}/ws/site`

export function Dashboard({ makeSocket }: { makeSocket?: (url: string) => WebSocketLike }) {
  const { id = '' } = useParams()
  const { token, user, logout, client } = useAuth()
  const navigate = useNavigate()
  const { lineup, members } = useTeam(id)
  const [store] = useState(createLiveStore)
  const conn = useRef<Connection | null>(null)

  useEffect(() => {
    if (!token) return
    const c = connectLive({
      url: siteSocketUrl(SERVER_URL),
      token,
      teamId: id,
      store,
      makeSocket,
      onRejected(reason, message) {
        if (reason === 'bad_token') {
          logout()
          navigate('/')
        } else navigate('/equipes', { state: { message } })
      },
    })
    conn.current = c
    return () => c.close()
  }, [token, id, store, makeSocket, logout, navigate])

  const editStrategy = useCallback((base: number, plan: RacePlan) => conn.current?.editStrategy(base, plan), [])
  const loadTrack = useCallback((sessionId: string) => loadSessionTrack(client, sessionId), [client])
  const role = lineup?.myRole ?? null
  const value = useMemo<DashboardValue>(
    () => ({ store, team: { id, carCategory: lineup?.carCategory ?? '', role }, members: members.map((m) => m.username), editStrategy, loadTrack }),
    [store, id, lineup?.carCategory, role, members, editStrategy, loadTrack],
  )
  const canManage = role === 'leader' || user?.isAdmin === true

  return (
    <DashboardShell
      value={value}
      actions={
        <>
          {canManage && <Link className="rounded-lg px-3 py-2 text-sm font-bold text-slate-200 hover:bg-white/10" to={`/equipe/${encodeURIComponent(id)}/membres`}>Membres</Link>}
          <Link className="rounded-lg px-3 py-2 text-sm font-bold text-slate-200 hover:bg-white/10" to="/equipes">Équipes</Link>
        </>
      }
    />
  )
}
