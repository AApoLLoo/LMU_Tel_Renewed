import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { SERVER_URL } from '../api/client'
import { useAuth } from '../api/useAuth'
import { DashboardShell } from '../dashboard/DashboardShell'
import type { DashboardValue, SavedSource, TraceSource, TrainingSource } from '../dashboard/context'
import { connectLive, type Connection, type WebSocketLike } from '../live/connection'
import { createLiveStore } from '../live/store'
import type { LapUpload } from '../protocol'
import { isFriend, isSolo } from '../solo'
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
  const traces = useMemo<TraceSource>(() => {
    // A recorded lap never changes: each is fetched once. shortcut: kept for the page's life, a few MB a long race; drop old ones if memory shows.
    const kept = new Map<string, Promise<LapUpload>>()
    return {
      sessions: () => client.sessions(id),
      laps: (sessionId) => client.sessionLaps(sessionId),
      lap(sessionId, lap) {
        const key = `${sessionId}|${lap}`
        let p = kept.get(key)
        if (!p) {
          p = client.lap(sessionId, lap)
          p.catch(() => kept.delete(key))
          kept.set(key, p)
        }
        return p
      },
    }
  }, [client, id])
  const training = useMemo<TrainingSource>(() => ({
    load: client.training, say: client.sayRun, setTest: client.setTest, removeTest: client.removeTest,
    tests: () => client.tests(id),
    addTest: (t) => client.addTest(id, t),
  }), [client, id])
  const saved = useMemo<SavedSource | undefined>(
    () => (isSolo() && !isFriend() ? { list: client.strategies, save: client.saveStrategy, remove: client.removeStrategy } : undefined),
    [client],
  )
  const role = lineup?.myRole ?? null
  const value = useMemo<DashboardValue>(
    () => ({ store, team: { id, role }, members: members.map((m) => m.username), editStrategy, loadTrack, traces, training, saved, readOnly: isFriend() }),
    [store, id, role, members, editStrategy, loadTrack, traces, training, saved],
  )
  const canManage = role === 'leader' || user?.isAdmin === true

  return (
    <DashboardShell
      value={value}
      actions={!isSolo() && (
        <>
          {canManage && <Link className="rounded-lg px-3 py-2 text-sm font-bold text-fg-1 hover:bg-ink-raised" to={`/equipe/${encodeURIComponent(id)}/membres`}>Membres</Link>}
          <Link className="rounded-lg px-3 py-2 text-sm font-bold text-fg-1 hover:bg-ink-raised" to="/equipes">Équipes</Link>
        </>
      )}
    />
  )
}
