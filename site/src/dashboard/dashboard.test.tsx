import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DEMO_MEMBERS, demoSnapshot } from '../live/demo'
import { createLiveStore } from '../live/store'
import type { SiteEvent } from '../protocol'
import { indicatorText } from './indicator'
import { DashboardShell } from './DashboardShell'
import type { DashboardValue } from './context'

const emptySnapshot: SiteEvent = {
  t: 'snapshot', session: null, laps: [], stints: [],
  averages: { fuel_per_lap: null, ve_per_lap: null, lap_time: null, laps_used: 0 },
  presence: [], active_driver: null, strategy: { version: 0, plan: {}, edited_by: null },
  chat: [], car: null, field: null, env: null, field_history: { laps: [], stops: [] },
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
