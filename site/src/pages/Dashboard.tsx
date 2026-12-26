import { useCallback, useEffect, useMemo } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { SERVER_URL } from '../api/client'
import { useAuth } from '../api/useAuth'
import { Chat } from '../dashboard/Chat'
import { DashboardShell } from '../dashboard/DashboardShell'
import type { DashboardValue, GameSource, RaceSource, SavedSource, SealSource, StorageSource, TrainingSource } from '../dashboard/context'
import { traceSource } from '../dashboard/sources'
import type { WebSocketLike } from '../live/connection'
import { useLiveStore } from '../live/useLiveStore'
import { PitWall } from '../paddock/Engineer'
import { isAlone, isSolo } from '../solo'
import type { RacePlan } from '../strategy/plan'
import { loadSessionTrack } from '../views/map/track'
import { useTeam } from './useTeam'

const action = 'rounded-lg px-3 py-2 text-sm font-bold text-fg-1 hover:bg-ink-raised'
const siteSocketUrl = (base: string) => `${base.replace(/^http/, 'ws')}/ws/site`

export function Dashboard({ makeSocket }: { makeSocket?: (url: string) => WebSocketLike }) {
  const { id = '' } = useParams()
  const { token, user, logout, client } = useAuth()
  const navigate = useNavigate()
  const { lineup, members } = useTeam(id)
  const { store, connection, rejected } = useLiveStore({ url: siteSocketUrl(SERVER_URL), token, teamId: id, makeSocket })
  useEffect(() => {
    if (!rejected) return
    if (rejected.reason === 'bad_token') {
      logout()
      navigate('/')
    } else navigate('/equipes', { state: { message: rejected.message } })
  }, [rejected, logout, navigate])

  const editStrategy = useCallback((base: number, plan: RacePlan) => connection.current?.editStrategy(base, plan), [connection])
  const sendChat = useCallback((text: string) => connection.current?.sendChat(text) ?? false, [connection])
  const loadTrack = useCallback((sessionId: string) => loadSessionTrack(client, sessionId), [client])
  const traces = useMemo(() => traceSource(() => client.sessions(id), (session) => [client, session]), [client, id])
  const training = useMemo<TrainingSource>(() => ({
    load: client.training, say: client.sayRun, setTest: client.setTest, removeTest: client.removeTest,
    tests: () => client.tests(id),
    addTest: (t) => client.addTest(id, t),
  }), [client, id])
  const saved = useMemo<SavedSource | undefined>(
    () => (isSolo() ? { list: client.strategies, save: client.saveStrategy, remove: client.removeStrategy, share: client.shareStrategy, friends: client.friendStrategies } : undefined),
    [client],
  )
  const seals = useMemo<SealSource | undefined>(
    () => (isSolo() ? { load: () => client.seal(id), seal: (session, lap, plan) => client.sealPlan(id, session, lap, plan), open: (session) => client.openSeal(id, session) } : undefined),
    [client, id],
  )
  const driven = useCallback(() => client.runs(id), [client, id])
  const races = useMemo<RaceSource>(() => ({ season: () => client.season(id), load: client.race }), [client, id])
  const storage = useMemo<StorageSource | undefined>(() => (isAlone() ? {
    read: () => client.storage(id), trim: (before) => client.trimStorage(id, before),
    // The room of a session comes back once the file is packed again.
    remove: (session) => client.deleteSession(session).then(() => client.trimStorage(id, 0)),
  } : undefined), [client, id])
  const game = useMemo<GameSource | undefined>(() => (isSolo() ? { read: client.gameSetups, make: client.makeSetup } : undefined), [client])
  const keepFile = useMemo<DashboardValue['keepFile']>(() => (isSolo() ? (name, data) => client.keepFile(name, data).then((f) => f.name) : undefined), [client])
  // Nothing waits for it, and a notification that does not come must not stop the page.
  const notify = useMemo<DashboardValue['notify']>(() => (isSolo() ? (title, text) => void client.notify(title, text).catch(() => {}) : undefined), [client])
  const role = lineup?.myRole ?? null
  const me = user?.username
  const value = useMemo<DashboardValue>(
    () => ({ store, team: { id, role }, members: members.map((m) => m.username), me, notify, editStrategy, sendChat, loadTrack, traces, training, driven, storage, saved, game, keepFile, seals, races, ghosts: isSolo() ? client.ghosts : undefined }),
    [store, id, role, members, me, notify, editStrategy, sendChat, loadTrack, traces, training, driven, storage, saved, game, keepFile, seals, races, client],
  )
  const canManage = role === 'leader' || user?.isAdmin === true

  return (
    <DashboardShell
      value={value}
      banner={isSolo() ? <PitWall team={id} leads={role === 'leader'} /> : <Chat />}
      actions={isSolo() ? <Link className={action} to="/paddock">Paddock</Link> : (
        <>
          {canManage && <Link className={action} to={`/equipe/${encodeURIComponent(id)}/membres`}>Membres</Link>}
          <Link className={action} to="/equipes">Équipes</Link>
        </>
      )}
    />
  )
}
