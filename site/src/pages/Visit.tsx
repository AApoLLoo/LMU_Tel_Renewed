// Another garage's dashboard, read only. The page is mine; what it shows comes from their server, which decides what may be seen.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { api, type Api } from '../api/client'
import { useAuth } from '../api/useAuth'
import { Chat } from '../dashboard/Chat'
import type { DashboardValue, TrainingSource } from '../dashboard/context'
import { DashboardShell } from '../dashboard/DashboardShell'
import { traceSource } from '../dashboard/sources'
import type { WebSocketLike } from '../live/connection'
import { useLiveStore } from '../live/useLiveStore'
import { garageUrl, usePaddock, useVisited, type Visited } from '../paddock/usePaddock'
import type { TabId } from '../prefs'
import { isSolo } from '../solo'
import { Loading } from '../ui/Loading'
import { loadNamedTrack, loadSessionTrack } from '../views/map/track'

/** Both PCs name their sessions alike: mine carry this mark. */
const MINE = 'moi~'
/** A garage that starts again gives a new pass: it is waited for this long. */
const NEW_PASS_MS = 5000
const TIMING: TabId[] = ['standings', 'control', 'recap']
const OPEN: TabId[] = ['wall', 'training', 'traces', 'standings', 'analysis', 'control', 'setup', 'recap']

const stintOver = (name: string) => `Ton relais au muret de ${name} est fini`

function VisitedDashboard({ garage, me, away, makeSocket }: { garage: Visited; /** My name in the Paddock. */ me: string; away: boolean; makeSocket?: (url: string) => WebSocketLike }) {
  const { client: mine } = useAuth()
  const navigate = useNavigate()
  const { token, team_id: teamId, engineer } = garage.visit
  const base = garageUrl(garage.id)
  const theirs = useMemo(() => api({ base, token }), [base, token])

  const { store, connection, rejected } = useLiveStore({ url: `${base.replace(/^http/, 'ws')}/ws/site`, token, teamId, makeSocket })
  useEffect(() => {
    if (!rejected) return
    const t = setTimeout(() => navigate('/paddock', { replace: true, state: { message: engineer && rejected.reason === 'closed' ? stintOver(garage.name) : rejected.message } }), rejected.reason === 'bad_token' ? NEW_PASS_MS : 0)
    return () => clearTimeout(t)
  }, [rejected, navigate, engineer, garage.name])

  // Their drivers, to plan with.
  const [members, setMembers] = useState<string[]>([])
  useEffect(() => {
    if (engineer) theirs.members(teamId).then((all) => setMembers(all.map((m) => m.username))).catch(() => {})
  }, [engineer, theirs, teamId])

  const at = useCallback((id: string): [Api, string] => (id.startsWith(MINE) ? [mine, id.slice(MINE.length)] : [theirs, id]), [mine, theirs])
  const traces = useMemo(() => traceSource(async () => {
    const own = mine.myLineups().then((all) => mine.sessions(all[0]!.id)).catch(() => [])
    const their = await theirs.sessions(teamId)
    return [...their, ...(await own).map((s) => ({ ...s, id: MINE + s.id, mine: true }))]
  }, at), [mine, theirs, teamId, at])
  // Discreet, their drawing of the circuit stays with them: mine is as good, if I drove there.
  const discreet = garage.level === 'timing'
  const loadTrack = useCallback((id: string) => (discreet ? loadNamedTrack(mine, store.getState().session?.track) : loadSessionTrack(...at(id))), [discreet, mine, store, at])
  const training = useMemo<TrainingSource>(() => {
    const never = () => Promise.reject(new Error('Une visite ne change rien'))
    return {
      load: (id) => {
        const [client, session] = at(id)
        return client.training(session)
      },
      say: never, tests: never, addTest: never, setTest: never, removeTest: never,
    }
  }, [at])
  const value = useMemo<DashboardValue>(() => {
    const open = garage.setup ? OPEN : OPEN.filter((t) => t !== 'setup')
    const help: Partial<DashboardValue> = {
      engineer, members, tabs: [...open, 'stints'],
      editStrategy: (base, plan) => connection.current?.editStrategy(base, plan),
      sendChat: (text) => connection.current?.sendChat(text) ?? false,
      me, notify: (title, text) => void mine.notify(title, text).catch(() => {}),
    }
    return {
      store, team: { id: garage.name, role: null }, members: [], editStrategy: () => {}, loadTrack, traces, training,
      readOnly: true, tabs: discreet ? TIMING : open, ...(engineer && help),
    }
  }, [store, connection, garage.name, discreet, garage.setup, loadTrack, traces, training, engineer, members, me, mine])

  return (
    <DashboardShell
      value={value}
      actions={<Link className="rounded-lg px-3 py-2 text-sm font-bold text-fg-1 hover:bg-ink-raised" to="/paddock">Retour au Paddock</Link>}
      banner={<>
        <p role="status" className="bg-rain/15 px-4 py-2 text-sm font-bold text-fg-1">
          {away ? `${garage.name} ne répond plus. La visite reprendra toute seule.` : engineer ? `Tu es au muret de ${garage.name} jusqu'à la fin du relais : sa stratégie et son chat te sont ouverts` : `Tu visites ${garage.name}`}
        </p>
        {engineer && <Chat />}
      </>}
    />
  )
}

export function Visit({ makeSocket }: { makeSocket?: (url: string) => WebSocketLike }) {
  const { garage: id = '' } = useParams()
  const { state } = usePaddock()
  const navigate = useNavigate()
  const now = state?.paddock?.garages.find((g) => g.id === id)
  const open = useVisited(now)
  const over = !state ? null : !now ? "Ce garage n'est plus là" : now.here && !now.visit ? (open?.visit.engineer ? stintOver(now.name) : `${now.name} a fermé son garage`) : null
  useEffect(() => {
    if (over) navigate('/paddock', { replace: true, state: { message: over } })
  }, [over, navigate])

  if (!isSolo()) return <Navigate to="/" replace />
  if (!open) return <Loading className="p-6" />
  // Nothing of what an open garage or its pit wall showed stays on screen once it is over.
  return <VisitedDashboard key={`${id} ${open.level} ${open.visit.engineer}`} garage={open} me={state?.me ?? ''} away={!now?.here} makeSocket={makeSocket} />
}
