// One screen of the wall: a garage's race at a glance. Its visit is light, and stops with the screen.
import { useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api, SERVER_URL, type Api } from '../api/client'
import { useAuth } from '../api/useAuth'
import { carClass } from '../classes'
import { DashboardContext, type DashboardValue } from '../dashboard/context'
import { isStale } from '../dashboard/indicator'
import { duration, lapTime, seconds, SESSION_KIND, WAITING } from '../format'
import type { WebSocketLike } from '../live/connection'
import { useLive } from '../live/useLive'
import { useLiveStore } from '../live/useLiveStore'
import type { Garage, GarageLive, GarageNear, MyGarage } from '../protocol'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { useNow } from '../useNow'
import { loadSessionTrack } from '../views/map/track'
import { TrackMap } from '../views/map/TrackMap'
import type { Happening } from './director'
import { liveOf } from './live'
import { MY_RACE } from './slots'
import { garageUrl, useVisited } from './usePaddock'

/** A full garage is asked again this often. */
const RETRY_MS = 10_000

type MakeSocket = (url: string) => WebSocketLike

const near = (n: GarageNear | null) => (n ? <>{n.driver} <b className="font-mono font-bold text-fg-1">{seconds(n.gap_s)}</b></> : WAITING)
const laps = (left: number | null | undefined, perLap: number | null) => (left != null && perLap ? `${(left / perLap).toFixed(1)} tours` : WAITING)

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-fg-3">{label}</dt>
      <dd className="min-w-0 truncate text-right text-fg-1">{children}</dd>
    </div>
  )
}

/** The race as `card` tells it, or as the screen itself reads it when there is no card: mine. */
function LiveRace({ url, client, token, teamId, card, open, away, name, makeSocket }: {
  url: string
  client: Api
  token: string | null
  teamId: string
  card?: GarageLive | null
  /** Fuel and tyres are shown. */
  open: boolean
  away: boolean
  name: string
  makeSocket?: MakeSocket
}) {
  const { store, rejected, retry } = useLiveStore({ url: `${url.replace(/^http/, 'ws')}/ws/site`, token, teamId, light: true, makeSocket })
  const field = useLive(store, (s) => s.field)
  const car = useLive(store, (s) => s.car)
  const averages = useLive(store, (s) => s.averages)
  const lastDataAt = useLive(store, (s) => s.lastDataAt)
  const now = useNow(1000)
  useEffect(() => {
    if (!rejected) return
    const t = setTimeout(retry, RETRY_MS)
    return () => clearTimeout(t)
  }, [rejected, retry])
  // Discreet, the circuit's drawing stays with them: the cars draw it.
  const loadTrack = useCallback((id: string) => loadSessionTrack(client, id), [client])
  const value = useMemo<DashboardValue>(() => ({ store, team: { id: teamId, role: null }, members: [], editStrategy: () => {}, loadTrack: open ? loadTrack : undefined, readOnly: true }), [store, teamId, open, loadTrack])

  const live = card === undefined ? liveOf(field) : card
  const said = away ? `${name} ne répond plus. L'écran reprendra tout seul.` : rejected?.message
  if (!live) return <p className="m-auto text-fg-2">{said ?? 'Personne en piste'}</p>
  const cls = live.class && carClass(live.class).label
  const wear = car?.tyres.wear
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-2">
        {live.class_position !== null && <b className="text-lg font-semibold italic text-fg-1">P{live.class_position} {cls}</b>}
        <span>{live.driver} au volant</span>
        <span className="text-fg-3">{[SESSION_KIND[live.kind], live.track].filter(Boolean).join(', ')}</span>
        {live.finished && <Badge>Arrivée</Badge>}
        {live.in_pits && <Badge>Aux stands</Badge>}
        {live.yellow && <Badge tone="warning">Drapeau jaune</Badge>}
      </div>
      {said && <p role="status" className="text-sm font-bold text-flag">{said}</p>}
      <div className={`flex min-h-0 flex-1 flex-col gap-4 transition-opacity duration-300 sm:flex-row ${away || isStale(lastDataAt, now) ? 'opacity-45' : ''}`}>
        {field && <DashboardContext.Provider value={value}><TrackMap compact /></DashboardContext.Provider>}
        <dl className={`flex shrink-0 flex-col gap-1 text-sm ${field ? 'sm:w-52' : 'flex-1'}`}>
          <Row label="Devant">{live.class_position === 1 ? 'personne' : near(live.ahead)}</Row>
          <Row label="Derrière">{live.class_position !== null && live.class_position === live.class_cars ? 'personne' : near(live.behind)}</Row>
          <Row label="Dernier tour"><span className="font-mono">{lapTime(live.last_lap_s)}</span></Row>
          <Row label="Meilleur tour"><span className="font-mono">{lapTime(live.best_lap_s)}</span></Row>
          <Row label="Reste">{duration(live.remaining_s)}</Row>
          {open && (
            <>
              <Row label="Essence">{laps(car?.fuel_l, averages.fuel_per_lap)}</Row>
              {averages.ve_per_lap !== null && <Row label="Énergie">{laps(car?.ve_fraction, averages.ve_per_lap)}</Row>}
              <Row label="Pneus"><span className="font-mono">{wear?.some((w) => w !== null) ? `${wear.map((w) => (w === null ? WAITING : Math.round(w * 100))).join(' ')} %` : WAITING}</span></Row>
            </>
          )}
        </dl>
      </div>
    </>
  )
}

/** Another garage. Nothing of what it showed stays once it is closed. */
function Theirs({ id, garages, makeSocket }: { id: string; garages: Garage[]; makeSocket?: MakeSocket }) {
  const now = garages.find((g) => g.id === id)
  const last = useVisited(now)
  const token = last?.visit.token ?? null
  const client = useMemo(() => api({ base: garageUrl(id), token }), [id, token])
  if (!now) return <p className="m-auto text-fg-2">Ce garage n'est plus là</p>
  if (now.here && !now.visit) return <p className="m-auto text-fg-2">{now.name} a fermé son garage</p>
  if (!last) return <p className="m-auto text-fg-2">{now.name} n'est pas là</p>
  const { level, live, name, visit } = now.visit ? { ...now, visit: now.visit } : last
  // The key: what an open garage showed goes away once it is discreet.
  return <LiveRace key={level} url={garageUrl(id)} client={client} token={visit.token} teamId={visit.team_id} card={live} open={level === 'open'} away={!now.here} name={name} makeSocket={makeSocket} />
}

function Mine({ teamId, makeSocket }: { teamId: string; makeSocket?: MakeSocket }) {
  const { client, token } = useAuth()
  return <LiveRace url={SERVER_URL} client={client} token={token} teamId={teamId} open away={false} name="Ma course" makeSocket={makeSocket} />
}

const LINK = 'flex min-h-9 shrink-0 items-center rounded-[9px] bg-ink-raised px-3 text-sm text-fg-1 hover:bg-ink-hover'

export function Screen({ n, garage, garages, mine, choose, event, turning, pinned, pin, makeSocket }: {
  n: number
  /** An id, `MY_RACE`, or nothing yet. */
  garage: string | null
  garages: Garage[]
  mine: MyGarage | null
  choose: (garage: string | null) => void
  /** What happens there now. */
  event: Happening | undefined
  /** The director shows the garages in turn on this screen. */
  turning: boolean
  /** Null without the director: nothing moves. */
  pinned: boolean | null
  pin: () => void
  makeSocket?: MakeSocket
}) {
  const here = garages.filter((g) => g.visit || g.id === garage)
  const name = garage === MY_RACE ? 'Ma course' : garages.find((g) => g.id === garage)?.name
  const to = garage === MY_RACE ? mine && `/equipe/${encodeURIComponent(mine.team_id)}` : garage && `/paddock/${encodeURIComponent(garage)}`
  return (
    <section aria-label={`Écran ${n}`} className={`nmfs-panel flex min-h-80 min-w-0 flex-col gap-2 p-4 ${event ? 'outline outline-2 outline-flag/70' : ''}`}>
      <div className="flex items-center gap-2">
        <select aria-label={`Garage de l'écran ${n}`} value={garage ?? ''} onChange={(e) => choose(e.target.value || null)}
          className="min-h-9 min-w-0 flex-1 truncate rounded-[9px] border border-transparent bg-transparent text-lg font-semibold italic text-fg-1 hover:border-line focus:border-us [&>option]:bg-ink-bg">
          <option value="">Choisis un garage</option>
          {mine && <option value={MY_RACE}>Ma course</option>}
          {here.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          {garage && !name && <option value={garage}>Garage parti</option>}
        </select>
        {pinned !== null && garage !== null && <Button variant={pinned ? 'primary' : 'ghost'} aria-pressed={pinned} aria-label={`Épingler l'écran ${n}`} className="min-h-9 shrink-0 px-3" onClick={pin}>{pinned ? 'Épinglé' : 'Épingler'}</Button>}
        {to && name && <Link to={to} aria-label={`Visiter ${name}`} className={LINK}>Visiter</Link>}
      </div>
      {event ? <p className="text-sm font-bold text-flag">{event.text}</p> : turning && <p className="text-sm text-fg-3">Tour des garages</p>}
      {garage === null ? <p className="m-auto text-fg-2">Choisis le garage à suivre sur cet écran.</p>
        : garage === MY_RACE ? mine ? <Mine key={mine.team_id} teamId={mine.team_id} makeSocket={makeSocket} /> : <p className="m-auto text-fg-2">Aucune course chez toi pour l'instant</p>
        : <Theirs key={garage} id={garage} garages={garages} makeSocket={makeSocket} />}
    </section>
  )
}
