// REST client for the team server (accounts, teams, recorded laps).
import type { FriendStrategy, NewSetup, SavedStrategy } from '../dashboard/context'
import type { Agenda, BestLap, DrivenRun, GameSetups, GarageLevel, GaragePc, GhostList, LapUpload, Meeting, PaddockState, PracticeTest, RaceRecord, Seal, SealedPlan, SeasonSession, SetupFile, Storage, TeamRole, Training } from '../protocol'

/** `same-origin`: the page comes from the team server itself (the app's build, `npm run build:app`). */
export function serverUrl(setting: string | undefined, pageOrigin: string): string {
  return setting === 'same-origin' ? pageOrigin : (setting ?? 'http://127.0.0.1:8080').replace(/\/+$/, '')
}

export const SERVER_URL = serverUrl(import.meta.env.VITE_SERVER_URL, window.location.origin)

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly requirePassword = false,
  ) {
    super(message)
  }
}

export interface Lineup { id: string; myRole: TeamRole | null }
export interface Member { username: string; role: TeamRole }
export interface Session { token: string; user: { username: string } }
export interface LapSummary {
  lap: number
  driver_name: string
  lap_time: number | null
  invalidated: boolean
  avg_speed_kmh: number
  sample_count: number
  has_samples: boolean
}

type OutlinePoint = { x: number; z: number; d: number }
export interface TrackAnswer { points: OutlinePoint[]; pit: [number, number][]; sectors_m: [number, number] | null }

export interface ApiOptions {
  base: string
  token: string | null
  /** A request made with a token was refused: the session is over. */
  onUnauthorized?: () => void
}

export function api({ base, token, onUnauthorized }: ApiOptions) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {}
    if (token) headers.authorization = `Bearer ${token}`
    const file = body instanceof Blob
    if (body !== undefined && !file) headers['content-type'] = 'application/json'
    let res: Response
    try {
      res = await fetch(`${base}${path}`, { method, headers, body: body === undefined || file ? body : JSON.stringify(body) })
    } catch {
      throw new ApiError('Serveur injoignable', 0)
    }
    const json: unknown = await res.json().catch(() => null)
    if (res.ok) return json as T
    const obj = (json ?? {}) as { error?: unknown; require_password?: unknown }
    const requirePassword = obj.require_password === true
    if (res.status === 401 && token && !requirePassword) onUnauthorized?.()
    const message = typeof obj.error === 'string' ? obj.error : `Erreur du serveur (${res.status})`
    throw new ApiError(message, res.status, requirePassword)
  }

  const team = (id: string) => `/api/teams/${encodeURIComponent(id)}`
  const member = (id: string, user: string) => `${team(id)}/members/${encodeURIComponent(user)}`
  const session = (id: string) => `/api/sessions/${encodeURIComponent(id)}`

  return {
    register: (username: string, password: string) => call<Session>('POST', '/api/auth/register', { username, password }),
    login: (username: string, password: string) => call<Session>('POST', '/api/auth/login', { username, password }),
    me: () => call<{ username: string; is_admin: boolean }>('GET', '/api/me'),
    myLineups: () => call<Lineup[]>('GET', '/api/my-lineups'),
    allTeams: () => call<Lineup[]>('GET', '/api/teams'),
    createTeam: (t: { id: string; password?: string }) => call<{ id: string }>('POST', '/api/teams', t),
    joinTeam: (id: string, password?: string) => call<{ ok: true }>('POST', `${team(id)}/join`, { password }),
    members: (id: string) => call<Member[]>('GET', `${team(id)}/members`),
    setRole: (id: string, username: string, role: TeamRole) => call<{ ok: true }>('PATCH', member(id, username), { role }),
    removeMember: (id: string, username: string) => call<{ ok: true }>('DELETE', member(id, username)),
    deleteTeam: (id: string) => call<{ ok: true }>('DELETE', team(id)),
    sessions: (teamId: string) => call<{ id: string; kind: string; track: string; started_at_ms: number; laps: number }[]>('GET', `${team(teamId)}/sessions`),
    sessionLaps: (sessionId: string) => call<LapSummary[]>('GET', `${session(sessionId)}/laps`),
    lap: (sessionId: string, lap: number) => call<LapUpload>('GET', `${session(sessionId)}/laps/${lap}`),
    training: (sessionId: string) => call<Training>('GET', `${session(sessionId)}/training`),
    sayRun: (sessionId: string, firstLap: number, said: { name?: string; note?: string }) => call<{ ok: true }>('PATCH', `${session(sessionId)}/runs/${firstLap}`, said),
    tests: (teamId: string) => call<PracticeTest[]>('GET', `${team(teamId)}/tests`),
    addTest: (teamId: string, t: Pick<PracticeTest, 'goal' | 'name' | 'laps'>) => call<PracticeTest[]>('POST', `${team(teamId)}/tests`, t),
    setTest: (id: number, state: PracticeTest['state']) => call<PracticeTest[]>('PATCH', `/api/tests/${id}`, { state }),
    removeTest: (id: number) => call<PracticeTest[]>('DELETE', `/api/tests/${id}`),
    /** Every run of the space, the latest first. */
    runs: (teamId: string) => call<DrivenRun[]>('GET', `${team(teamId)}/runs`),
    storage: (teamId: string) => call<Storage>('GET', `${team(teamId)}/storage`),
    trimStorage: (teamId: string, before_ms: number) => call<Storage>('POST', `${team(teamId)}/storage/trim`, { before_ms }),
    deleteSession: (sessionId: string) => call<{ ok: true }>('DELETE', session(sessionId)),
    /** Every session of the team, with how it ended. */
    season: (teamId: string) => call<SeasonSession[]>('GET', `${team(teamId)}/season`),
    /** All that is kept of one. */
    race: (sessionId: string) => call<RaceRecord>('GET', `${session(sessionId)}/race`),
    /** Of the team's last race with one: its plan is always readable by the team. */
    seal: (teamId: string) => call<Seal | null>('GET', `${team(teamId)}/seal`),
    sealPlan: (teamId: string, session_id: string, lap: number, plan: SealedPlan) => call<{ ok: true }>('POST', `${team(teamId)}/seal`, { session_id, lap, plan }),
    openSeal: (teamId: string, session_id: string) => call<{ ok: true }>('POST', `${team(teamId)}/seal/open`, { session_id }),
    /** Kept by the app on this PC, not by the server. */
    strategies: () => call<SavedStrategy[]>('GET', '/pc/strategies'),
    saveStrategy: (s: Pick<SavedStrategy, 'name' | 'track' | 'plan'>) => call<SavedStrategy[]>('PUT', '/pc/strategies', s),
    removeStrategy: (name: string) => call<SavedStrategy[]>('DELETE', `/pc/strategies?name=${encodeURIComponent(name)}`),
    shareStrategy: (name: string, shared: boolean) => call<SavedStrategy[]>('PUT', '/pc/strategies/shared', { name, shared }),
    friendStrategies: () => call<FriendStrategy[]>('GET', '/pc/paddock/strategies').catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return null
      throw e
    }),
    /** The setups of the game on this PC, with their settings; null when it is not found. */
    gameSetups: () => call<GameSetups | null>('GET', '/pc/setups'),
    makeSetup: (s: NewSetup) => call<{ name: string }>('POST', '/pc/setups', s),
    /** In the downloads of this PC, never in place of another. */
    keepFile: (name: string, data: Blob) => call<{ name: string }>('PUT', `/pc/downloads/${encodeURIComponent(name)}`, data),
    /** Shown by Windows, outside the page. */
    notify: (title: string, text: string) => call<null>('POST', '/pc/notify', { title, text }),
    /** Answered by the app on this PC: every answer is the whole state. */
    paddock: () => call<PaddockState>('GET', '/pc/paddock'),
    createPaddock: (me: string, name: string) => call<PaddockState>('PUT', '/pc/paddock', { me, name }),
    joinPaddock: (me: string, code: string) => call<PaddockState>('PUT', '/pc/paddock', { me, code }),
    leavePaddock: () => call<PaddockState>('DELETE', '/pc/paddock'),
    /** The code stops working and another takes its place; `out`: a PC that does not get it. */
    newPaddockCode: (out: string | null) => call<PaddockState>('POST', '/pc/paddock/code', { out }),
    /** The races planned together. Every change answers with the whole list. */
    agenda: () => call<Agenda>('GET', '/pc/paddock/agenda'),
    proposeRace: (race: Pick<Meeting, 'track' | 'start_ms' | 'hours' | 'note'>) => call<Agenda>('POST', '/pc/paddock/agenda', race),
    answerRace: (id: string, coming: boolean) => call<Agenda>('PUT', `/pc/paddock/agenda/${encodeURIComponent(id)}`, { coming }),
    callOffRace: (id: string) => call<Agenda>('DELETE', `/pc/paddock/agenda/${encodeURIComponent(id)}`),
    /** Saved in the game on this PC; `null` when the game is not found. */
    mySetups: () => call<SetupFile[] | null>('GET', '/pc/paddock/setups'),
    offerSetups: (show_setup: boolean, offered: string[]) => call<PaddockState>('PUT', '/pc/paddock/setups', { show_setup, offered }),
    garageSetups: (garage: string) => call<SetupFile[]>('GET', `/pc/garages/${encodeURIComponent(garage)}/setups`),
    /** Always a new file in the game; answers its name there. */
    saveSetup: (garage: string, file: SetupFile) => call<{ name: string }>('PUT', `/pc/garages/${encodeURIComponent(garage)}/setup`, file),
    /** The laps left in the Paddock. Every change answers with the whole list. */
    ghosts: () => call<GhostList>('GET', '/pc/paddock/ghosts'),
    leaveLap: (post: { of: string | null; track: string; class: string; vehicle: string; lap: LapUpload }) => call<GhostList>('PUT', '/pc/paddock/ghosts', post),
    ghost: (id: string) => call<LapUpload>('GET', `/pc/paddock/ghosts/${encodeURIComponent(id)}`),
    withdrawLap: (id: string) => call<GhostList>('DELETE', `/pc/paddock/ghosts/${encodeURIComponent(id)}`),
    /** Mine, by circuit and class. */
    bests: (teamId: string) => call<BestLap[]>('GET', `${team(teamId)}/bests`),
    /** Its leader only. */
    setGarage: (teamId: string, g: { name?: string; level?: GarageLevel }) => call<{ ok: true }>('PATCH', `${team(teamId)}/garage`, g),
    inviteEngineer: (teamId: string, pc: GaragePc) => call<{ ok: true }>('POST', `${team(teamId)}/engineer`, { pc: pc.id, name: pc.name }),
    thankEngineer: (teamId: string) => call<{ ok: true }>('DELETE', `${team(teamId)}/engineer`),
    /** The circuit kept by the server for this session's track, without points when none is known yet; older servers send the outline alone. */
    track: (sessionId: string) => call<TrackAnswer | OutlinePoint[]>('GET', `${session(sessionId)}/track`),
    /** A circuit by its name, without points when nobody of the team drove there. */
    namedTrack: (teamId: string, name: string) => call<TrackAnswer>('GET', `${team(teamId)}/track?name=${encodeURIComponent(name)}`),
  }
}

export type Api = ReturnType<typeof api>
