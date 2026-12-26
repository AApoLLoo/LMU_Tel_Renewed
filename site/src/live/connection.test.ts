import type { LapRecord, SiteEvent, SiteRequest } from '../protocol'
import { connectLive, type WebSocketLike } from './connection'
import { createLiveStore } from './store'
import { setRace, type RacePlan } from '../strategy/plan'
import { createStrategyEditor } from '../strategy/useStrategy'

class FakeSocket implements WebSocketLike {
  sent: SiteRequest[] = []
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  constructor(public url: string) {}
  send(data: string) { this.sent.push(JSON.parse(data) as SiteRequest) }
  close() { this.closed = true }
  open() { this.onopen?.() }
  receive(e: SiteEvent | string) { this.onmessage?.({ data: typeof e === 'string' ? e : JSON.stringify(e) }) }
  drop() { this.onclose?.() }
}

const lap = (n: number): LapRecord => ({
  session_id: 's1', lap: n, driver: 'max', lap_time: 100, fuel_used: 3, ve_used: null, invalidated: false, pit_lap: false, sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null,
})
const snapshot = (laps: number): SiteEvent => ({
  t: 'snapshot', session: null, laps: Array.from({ length: laps }, (_, i) => lap(i + 1)), stints: [],
  averages: { fuel_per_lap: null, ve_per_lap: null, lap_time: null, laps_used: 0 }, presence: [], active_driver: null,
  strategy: { version: 1, plan: null, edited_by: null }, chat: [], car: null, field: null, env: null, field_history: { laps: [], stops: [] }, cautions: [],
})

function setup() {
  const sockets: FakeSocket[] = []
  const store = createLiveStore()
  const onRejected = vi.fn()
  const conn = connectLive({
    url: 'wss://server.test/ws/site', token: 'jwt', teamId: 'team-1', store, onRejected,
    makeSocket: (url) => { const s = new FakeSocket(url); sockets.push(s); return s },
    now: () => 1000,
  })
  const last = () => sockets[sockets.length - 1]!
  return { sockets, store, onRejected, conn, last }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('hello_sent_on_open', () => {
  const { last, store } = setup()
  expect(store.getState().status).toBe('connecting')
  expect(last().url).toBe('wss://server.test/ws/site')
  last().open()
  expect(last().sent).toEqual([{ t: 'hello', protocol_version: 1, token: 'jwt', team_id: 'team-1', light: false }])
})

test('welcome_then_snapshot_goes_live', () => {
  const { last, store } = setup()
  last().open()
  last().receive({ t: 'welcome', role: 'member' })
  last().receive(snapshot(2))
  expect(store.getState().status).toBe('live')
  expect(store.getState().role).toBe('member')
  expect(store.getState().laps).toHaveLength(2)
})

test('reconnect_snapshot_replaces_state', () => {
  const { last, store, sockets } = setup()
  last().open()
  last().receive({ t: 'welcome', role: 'member' })
  last().receive(snapshot(3))
  last().drop()
  expect(store.getState().status).toBe('reconnecting')
  vi.advanceTimersByTime(1000)
  expect(sockets).toHaveLength(2)
  last().open()
  last().receive({ t: 'welcome', role: 'member' })
  last().receive(snapshot(2))
  expect(store.getState().laps.map((l) => l.lap)).toEqual([1, 2])
})

test('backoff_grows_and_resets', () => {
  const { last, sockets } = setup()
  const retryAfter = (ms: number) => {
    const before = sockets.length
    last().drop()
    vi.advanceTimersByTime(ms - 1)
    expect(sockets).toHaveLength(before)
    vi.advanceTimersByTime(1)
    expect(sockets).toHaveLength(before + 1)
  }
  for (const s of [1, 2, 4, 8, 16, 30, 30]) retryAfter(s * 1000)
  last().open()
  last().receive({ t: 'welcome', role: 'member' })
  retryAfter(1000)
})

test('rejected_stops_reconnecting', () => {
  const { last, store, sockets, onRejected } = setup()
  last().open()
  last().receive({ t: 'rejected', reason: 'not_member', message: 'Pas membre' })
  last().drop()
  vi.advanceTimersByTime(120_000)
  expect(sockets).toHaveLength(1)
  expect(store.getState().status).toBe('rejected')
  expect(onRejected).toHaveBeenCalledWith('not_member', 'Pas membre')
})

test('bad_token_logs_out', () => {
  const { last, onRejected } = setup()
  last().open()
  last().receive({ t: 'rejected', reason: 'bad_token', message: 'Session expirée' })
  expect(onRejected).toHaveBeenCalledWith('bad_token', 'Session expirée')
})

test('conflict_sets_notice_with_author', () => {
  const { last, store, conn } = setup()
  last().open()
  last().receive({ t: 'welcome', role: 'member' })
  conn.editStrategy(1, { schema: 1 })
  expect(last().sent[1]).toEqual({ t: 'strategy_edit', base_version: 1, plan: { schema: 1 } })
  last().receive({ t: 'strategy_conflict', current: { version: 5, plan: { schema: 1, notes: 'x' }, edited_by: 'lea' } })
  expect(store.getState().strategy.version).toBe(5)
  expect(store.getState().notice).toEqual({
    text: "Plan modifié par lea entre-temps : ta modification n'a pas été appliquée", at: 1000,
  })
  last().receive({ t: 'error', message: 'Plan trop gros' })
  expect(store.getState().notice?.text).toBe('Plan trop gros')
  last().receive('pas du json')
  expect(store.getState().notice?.text).toBe('Plan trop gros')
})

test('a_chat_message_is_sent_or_kept', () => {
  const { conn, last, store } = setup()
  expect(conn.sendChat('salut')).toBe(false)
  expect(store.getState().notice?.text).toMatch(/Hors ligne/)
  last().open()
  expect(conn.sendChat('salut')).toBe(true)
  expect(last().sent.at(-1)).toEqual({ t: 'chat_send', text: 'salut' })
})

test('close_stops_everything', () => {
  const { last, sockets, conn, store } = setup()
  last().open()
  conn.close()
  expect(sockets[0]!.closed).toBe(true)
  last().drop()
  vi.advanceTimersByTime(120_000)
  expect(sockets).toHaveLength(1)
  expect(store.getState().status).toBe('idle')
})

test('a_refused_edit_does_not_hold_the_next_ones', () => {
  const { last, store, conn } = setup()
  last().open()
  last().receive({ t: 'welcome', role: 'member' })
  last().receive(snapshot(0))
  const editor = createStrategyEditor(store, (v, p) => conn.editStrategy(v, p))
  editor.subscribe(() => {})
  editor.edit((p) => setRace(p, { tank_l: 100 }))
  last().receive({ t: 'error', message: 'Stratégie trop volumineuse' })
  expect(store.getState().notice?.text).toBe('Stratégie trop volumineuse')
  editor.edit((p) => setRace(p, { tank_l: 80 }))
  const sent = last().sent.filter((r) => r.t === 'strategy_edit').map((r) => (r.plan as RacePlan).race.tank_l)
  expect(sent).toEqual([100, 80])
})
