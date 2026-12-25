import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DashboardShell } from '../dashboard/DashboardShell'
import { DEMO_MEMBERS, demoSnapshot } from '../live/demo'
import { createLiveStore } from '../live/store'

beforeEach(() => localStorage.clear())

function setup(t: number, change: (s: ReturnType<typeof demoSnapshot>) => ReturnType<typeof demoSnapshot> = (s) => s) {
  const store = createLiveStore()
  act(() => {
    store.apply({ t: 'snapshot', ...change(demoSnapshot(t)) }, 0)
    store.setStatus('live')
  })
  render(<MemoryRouter><DashboardShell value={{ store, team: { id: 'nmfs', role: 'member' }, members: DEMO_MEMBERS.map((m) => m.username), editStrategy: () => {} }} /></MemoryRouter>)
}

test('the_flag_leads_to_the_final_summary', async () => {
  setup(6 * 3600)
  fireEvent.click(screen.getByRole('button', { name: 'Voir le résumé' }))
  expect(await screen.findByText(/résultat final/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Voir le résumé' })).toBeNull()
  expect(within(screen.getByRole('list', { name: 'Moments clés' })).getAllByText(/passe le volant à/).length).toBeGreaterThan(10)
  expect(document.body.textContent).not.toMatch(/NaN|undefined|Infinity/)
})

test('before_the_flag_the_summary_is_provisional', async () => {
  setup(4500)
  expect(screen.queryByRole('button', { name: 'Voir le résumé' })).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: 'Résumé' }))
  expect(await screen.findByText(/provisoire/)).toBeTruthy()
})

test('the_band_counts_down_to_the_stop_then_times_it', () => {
  setup(4600)
  expect(screen.getByTestId('to-stop')).toBeTruthy()
})

test('in_the_pits_the_band_shows_a_timer', () => {
  setup(4600, (s) => ({ ...s, field: { ...s.field!, vehicles: s.field!.vehicles.map((v) => (v.is_player ? { ...v, in_pits: true } : v)) } }))
  expect(screen.getByRole('timer').textContent).toBe('Aux stands 0 s')
  expect(screen.queryByTestId('to-stop')).toBeNull()
})
