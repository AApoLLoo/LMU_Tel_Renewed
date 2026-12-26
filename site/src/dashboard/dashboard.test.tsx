import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DEMO_MEMBERS, demoSnapshot } from '../live/demo'
import { createLiveStore } from '../live/store'
import type { SiteEvent, Snapshot } from '../protocol'
import { indicatorText } from './indicator'
import { DashboardShell } from './DashboardShell'
import type { DashboardValue } from './context'

const emptySnapshot: SiteEvent = {
  t: 'snapshot', session: null, laps: [], stints: [],
  averages: { fuel_per_lap: null, ve_per_lap: null, lap_time: null, laps_used: 0 },
  presence: [], active_driver: null, strategy: { version: 0, plan: {}, edited_by: null },
  chat: [], car: null, field: null, env: null, field_history: { laps: [], stops: [] }, cautions: [],
}

function renderShell() {
  const store = createLiveStore()
  const value: DashboardValue = {
    store,
    team: { id: 'nmfs', role: 'member' },
    members: ['max', 'lea'],
    editStrategy: () => {},
  }
  render(<MemoryRouter><DashboardShell value={value} /></MemoryRouter>)
  return store
}

test('indicator_states', () => {
  const presence = [{ user: 'max', state: 'driving' as const, in_game_name: 'M. Max', last_seen_ms: 0 }]
  expect(indicatorText({ status: 'live', lastDataAt: 9600, activeDriver: 'max', presence }, 10_000))
    .toEqual({ tone: 'live', text: "max · données d'il y a 0.4 s" })
  expect(indicatorText({ status: 'live', lastDataAt: null, activeDriver: null, presence: [] }, 10_000))
    .toEqual({ tone: 'idle', text: 'Connecté · aucun bridge' })
  expect(indicatorText({ status: 'reconnecting', lastDataAt: 9000, activeDriver: 'max', presence }, 10_000))
    .toEqual({ tone: 'warn', text: 'Reconnexion…' })
  expect(indicatorText({ status: 'live', lastDataAt: -2000, activeDriver: 'max', presence }, 10_000))
    .toEqual({ tone: 'warn', text: 'Bridge silencieux depuis 12 s' })
})

test('dashboard_waiting_states', async () => {
  const store = renderShell()
  act(() => {
    store.setStatus('live')
    store.apply(emptySnapshot, 0)
  })
  await screen.findByRole('tab', { name: 'Direct' })
  await screen.findByText(/en attente des données du bridge/i)
  const text = document.body.textContent ?? ''
  expect(text).not.toMatch(/NaN|undefined|Infinity/)
  expect(text).toContain('Connecté · aucun bridge')
})

test('tabs_in_order', async () => {
  renderShell()
  await screen.findByRole('tablist')
  expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Direct', 'Entraînement', 'Stratégie', 'Télémétrie', 'Classement', 'Analyse', 'Direction de course', 'Setup', 'Résumé'])
  expect(screen.queryByTestId('driver-column')).toBeNull()
})

test('a_friend_s_session_is_only_read', async () => {
  const store = createLiveStore()
  const snap = demoSnapshot(4500)
  store.apply({ t: 'snapshot', ...snap, strategy: { version: 2, plan: {}, edited_by: null } }, 0)
  const editStrategy = vi.fn()
  const value: DashboardValue = { store, team: { id: 'seul', role: 'member' }, members: DEMO_MEMBERS.map((m) => m.username), editStrategy }
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'stints' }))
  // At home, the plan of the running stint is written down.
  const mine = render(<MemoryRouter><DashboardShell value={value} /></MemoryRouter>)
  await screen.findByRole('tab', { name: 'Stratégie', selected: true })
  expect(editStrategy).toHaveBeenCalled()
  mine.unmount()
  editStrategy.mockClear()

  render(<MemoryRouter><DashboardShell value={{ ...value, readOnly: true }} /></MemoryRouter>)
  await screen.findByRole('tab', { name: 'Direct', selected: true })
  expect(screen.queryByRole('tab', { name: 'Stratégie' })).toBeNull()
  expect(editStrategy).not.toHaveBeenCalled()
})

/** A tab of a garage that is visited: no plan and no members come with it. */
async function visited(tab: string, over: Partial<Snapshot> = {}) {
  cleanup()
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(20_000), strategy: { version: 0, plan: {}, edited_by: null }, ...over }, Date.now())
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab }))
  render(<MemoryRouter><DashboardShell value={{ store, team: { id: 'Vortex', role: null }, members: [], editStrategy: () => {}, readOnly: true }} /></MemoryRouter>)
  await waitFor(() => expect(document.querySelector('main')!.textContent).not.toBe(''))
  return store.getState()
}

test('a_visit_shows_no_plan', async () => {
  const s = await visited('wall')
  const card = within(await screen.findByTestId('what-if'))
  // Where they would come out is measured; when they mean to stop is not known.
  expect(card.getByText('Et si on rentre ?')).toBeTruthy()
  expect(card.getAllByText(/^P\d+$/)).toHaveLength(3)
  expect(document.body.textContent).not.toMatch(/arrêt prévu|arrêt dans|Relais à venir|jusqu'à|marge|objectif|arrêt en moins|tours faits|hors de portée|undercut|À portée/)
  // The band: the runs with who drove them, the last one up to now.
  const band = within(screen.getByLabelText('La course'))
  expect(band.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(s.stints.map((r, i) => `Relais ${i + 1} · ${r.driver}`))
  const last = band.getAllByRole('button').at(-1)!
  const now = parseFloat(screen.getByTestId('race-summary').style.left)
  expect(parseFloat(last.style.left) + parseFloat(last.style.width)).toBeCloseTo(now, 0)
})

test('a_visit_tells_the_drivers_apart', async () => {
  const s = await visited('recap')
  const drivers = [...new Set(s.laps.map((l) => l.driver))]
  expect(drivers.length).toBeGreaterThan(1)
  const times = within((await screen.findByText('Temps de conduite')).closest('section, div.nmfs-panel, [class*=panel]') as HTMLElement)
  const colors = new Map(times.getAllByRole('listitem').map((li) => [li.querySelector('.truncate')!.textContent, (li.querySelector('.rounded-full') as HTMLElement).style.backgroundColor]))
  expect([...colors.keys()]).toEqual(drivers)
  expect(new Set(colors.values()).size).toBe(drivers.length)
  // On the band, each past run has the colour of who drove it.
  const band = within(screen.getByLabelText('La course')).getAllByRole('button')
  expect(band.map((b) => b.style.backgroundColor)).toEqual(s.stints.map((r) => colors.get(r.driver)))
})

test('a_visit_does_not_say_there_is_nothing_to_decide', async () => {
  const { car, averages } = demoSnapshot(20_000)
  await visited('wall', { env: null, car: { ...car!, track_limits_steps: 0 }, averages: { ...averages, lap_time: null } })
  await screen.findByTestId('what-if')
  expect(screen.queryByText('Rien à décider')).toBeNull()
})

test('a_visit_blames_no_plan_for_worn_tyres', async () => {
  // Worn out within a few laps: at home, the plan is told off for keeping them.
  const laps = demoSnapshot(20_000).laps.map((l) => ({ ...l, tyre_wear: l.tyre_wear.map((w) => w && 1 - (1 - w) * 5.5) as typeof l.tyre_wear }))
  await visited('analysis', { laps })
  await screen.findByText('Usure par tour')
  expect(screen.queryByText(/Le plan garde ces pneus/)).toBeNull()
  await visited('wall', { laps })
  await screen.findByTestId('what-if')
  expect(screen.queryByText(/Pneus : il en manque/)).toBeNull()
})

test('a_visit_advises_nothing_under_caution', async () => {
  const field = demoSnapshot(20_000).field!
  const over = { field: { ...field, session: { ...field.session, yellow_flag_state: 4, game_phase: 6 } } }
  await visited('wall', over)
  await screen.findByTestId('what-if')
  expect(screen.queryByRole('button', { name: 'Rentrer ce tour' })).toBeNull()
  await visited('control', over)
  await screen.findByText('Drapeaux')
  expect(screen.queryByText(/^Neutralisation · /)).toBeNull()
})
