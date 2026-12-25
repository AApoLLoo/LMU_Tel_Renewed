// Another garage's dashboard, read only. The page is mine; what it shows comes from their server, which decides what may be seen.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { api, SERVER_URL, type Api } from '../api/client'
import { useAuth } from '../api/useAuth'
import type { DashboardValue, TrainingSource } from '../dashboard/context'
import { DashboardShell } from '../dashboard/DashboardShell'
import { traceSource } from '../dashboard/sources'
import { connectLive, type WebSocketLike } from '../live/connection'
import { createLiveStore } from '../live/store'
import { usePaddock } from '../paddock/usePaddock'
import type { TabId } from '../prefs'
import type { Garage, GarageVisit } from '../protocol'
import { isSolo } from '../solo'
import { Loading } from '../ui/Loading'
import { loadSessionTrack } from '../views/map/track'

/** Both PCs name their sessions alike: mine carry this mark. */
const MINE = 'moi~'
/** A garage that starts again gives a new pass: it is waited for this long. */
const NEW_PASS_MS = 5000
const TIMING: TabId[] = ['standings', 'control', 'recap']
const OPEN: TabId[] = ['wall', 'training', 'traces', 'standings', 'analysis', 'control', 'setup', 'recap']

type Visited = Garage & { visit: GarageVisit }

function VisitedDashboard({ garage, away, makeSocket }: { garage: Visited; away: boolean; makeSocket?: (url: string) => WebSocketLike }) {
  const { client: mine } = useAuth()
  const navigate = useNavigate()
  const [store] = useState(createLiveStore)
  const { token, team_id: teamId } = garage.visit
  const base = `${SERVER_URL}/pc/garages/${encodeURIComponent(garage.id)}`
  const theirs = useMemo(() => api({ base, token }), [base, token])

  useEffect(() => {
    let late: ReturnType<typeof setTimeout> | undefined
    const c = connectLive({
      url: `${base.replace(/^http/, 'ws')}/ws/site`,
      token,
      teamId,
      store,
      makeSocket,
      onRejected(reason, message) {
        const back = () => navigate('/paddock', { replace: true, state: { message } })
        if (reason === 'bad_token') late = setTimeout(back, NEW_PASS_MS)
        else back()
      },
    })
    return () => {
      clearTimeout(late)
      c.close()
    }
  }, [base, token, teamId, store, makeSocket, navigate])

  const at = useCallback((id: string): [Api, string] => (id.startsWith(MINE) ? [mine, id.slice(MINE.length)] : [theirs, id]), [mine, theirs])
  const traces = useMemo(() => traceSource(async () => {
    const own = mine.myLineups().then((all) => mine.sessions(all[0]!.id)).catch(() => [])
    const their = await theirs.sessions(teamId)
    return [...their, ...(await own).map((s) => ({ ...s, id: MINE + s.id, mine: true }))]
  }, at), [mine, theirs, teamId, at])
  const loadTrack = useCallback((id: string) => loadSessionTrack(...at(id)), [at])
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
  const value = useMemo<DashboardValue>(() => ({
    store, team: { id: garage.name, role: null }, members: [], editStrategy: () => {}, loadTrack, traces, training,
    readOnly: true, tabs: garage.level === 'timing' ? TIMING : garage.setup ? OPEN : OPEN.filter((t) => t !== 'setup'),
  }), [store, garage.name, garage.level, garage.setup, loadTrack, traces, training])

  return (
    <DashboardShell
      value={value}
      actions={<Link className="rounded-lg px-3 py-2 text-sm font-bold text-fg-1 hover:bg-ink-raised" to="/paddock">Retour au Paddock</Link>}
      banner={<p role="status" className="bg-rain/15 px-4 py-2 text-sm font-bold text-fg-1">{away ? `${garage.name} ne répond plus. La visite reprendra toute seule.` : `Tu visites ${garage.name}`}</p>}
    />
  )
}

export function Visit({ makeSocket }: { makeSocket?: (url: string) => WebSocketLike }) {
  const { garage: id = '' } = useParams()
  const { state } = usePaddock()
  const navigate = useNavigate()
  const now = state?.paddock?.garages.find((g) => g.id === id)
  // As it was when it last answered: a race changes host, an app starts again.
  const [open, setOpen] = useState<Visited | null>(null)
  if (now?.visit && (now.visit.token !== open?.visit.token || now.level !== open.level || now.name !== open.name || now.setup !== open.setup)) setOpen({ ...now, visit: now.visit })
  const over = !state ? null : !now ? "Ce garage n'est plus là" : now.here && !now.visit ? `${now.name} a fermé son garage` : null
  useEffect(() => {
    if (over) navigate('/paddock', { replace: true, state: { message: over } })
  }, [over, navigate])

  if (!isSolo()) return <Navigate to="/" replace />
  if (!open) return <Loading className="p-6" />
  // Nothing of what an open garage showed stays on screen once it is discreet.
  return <VisitedDashboard key={`${id} ${open.level}`} garage={open} away={!now?.here} makeSocket={makeSocket} />
}
