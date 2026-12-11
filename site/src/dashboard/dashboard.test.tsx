import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { createLiveStore } from '../live/store'
import type { SiteEvent } from '../protocol'
import { indicatorText } from './indicator'
import { DashboardShell } from './DashboardShell'
import type { DashboardValue } from './context'

const emptySnapshot: SiteEvent = {
  t: 'snapshot', session: null, laps: [], stints: [],
  averages: { fuel_per_lap: null, ve_per_lap: null, lap_time: null, laps_used: 0 },
  presence: [], active_driver: null, strategy: { version: 0, plan: {}, edited_by: null },
  chat: [], car: null, field: null, env: null,
}

function renderShell() {
  const store = createLiveStore()
  const value: DashboardValue = {
    store,
    team: { id: 'fbt', carCategory: 'Hypercar', role: 'member' },
    members: ['max', 'lea'],
    editStrategy: () => {},
  }
  render(<MemoryRouter><DashboardShell value={value} /></MemoryRouter>)
  return store
}

test('indicator_states', () => {
  const presence = [{ user: 'max', state: 'driving' as const, in_game_name: 'M. Max', last_seen_ms: 0 }]
  expect(indicatorText({ status: 'live', lastDataAt: 9600, activeDriver: 'max', presence }, 10_000))
    .toEqual({ tone: 'live', text: 'En direct · max · il y a 0.4 s' })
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
  await screen.findByRole('tab', { name: 'Stratégie' })
  const text = document.body.textContent ?? ''
  expect(text).not.toMatch(/NaN|undefined|Infinity/)
  expect(text).toContain('en attente')
  expect(text).toContain('Connecté · aucun bridge')
})

test('mobile_tabs_first', async () => {
  window.innerWidth = 390
  renderShell()
  const tabs = await screen.findByRole('tablist')
  const driverColumn = screen.getByTestId('driver-column')
  // Small screens: tabs come first in the page flow; the driver column moves to the left on large ones.
  expect(tabs.compareDocumentPosition(driverColumn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(driverColumn.className).toContain('lg:order-first')
})
