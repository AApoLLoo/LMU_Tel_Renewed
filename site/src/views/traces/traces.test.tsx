import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue, type TraceSource } from '../../dashboard/context'
import { DEMO_MEMBERS, demoSnapshot, demoTraces } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import TracesView from '../TracesView'

function setup(traces?: TraceSource) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
  const value: DashboardValue = {
    store, team: { id: 'demo', role: 'leader' }, members: DEMO_MEMBERS.map((m) => m.username), editStrategy: () => {},
    traces: traces ?? demoTraces(store),
  }
  render(<DashboardContext.Provider value={value}><TracesView /></DashboardContext.Provider>)
  return { store }
}

test('compares_the_last_lap_to_the_best_by_default', async () => {
  const { store } = setup()
  const laps = store.getState().laps.filter((l) => l.lap_time)
  const last = laps[laps.length - 1]!
  const best = laps.filter((l) => l.lap !== last.lap && !l.invalidated).sort((a, b) => a.lap_time! - b.lap_time!)[0]!
  const summary = await screen.findByTestId('traces-summary')
  expect(summary.textContent).toContain(`Tour ${last.lap}`)
  expect(summary.textContent).toContain(`référence : tour ${best.lap}`)
  expect(screen.getByLabelText('Écart cumulé')).toBeTruthy()
  expect(screen.getByLabelText('Vitesse, tour comparé')).toBeTruthy()
  // The demo circuit has six corners, each with its loss or gain.
  const rows = within(screen.getByTestId('corners')).getAllByRole('row').slice(1)
  expect(rows).toHaveLength(6)
  expect(rows[0]!.textContent).toMatch(/^V1[+−±]\d\.\d\d s/)
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/)
})

test('picking_a_reference_compares_against_it', async () => {
  setup()
  await screen.findByTestId('traces-summary')
  const select = screen.getByLabelText('Tour de référence') as HTMLSelectElement
  const other = [...select.options].find((o) => o.value && o.value !== select.value)!.value
  fireEvent.change(select, { target: { value: other } })
  await waitFor(() => expect(screen.getByTestId('traces-summary').textContent).toContain(`référence : tour ${other}`))
})

test('choosing_a_lap_stops_following_the_last_one', async () => {
  setup()
  await screen.findByTestId('traces-summary')
  const follow = screen.getByLabelText('Suivre le dernier tour') as HTMLInputElement
  expect(follow.checked).toBe(true)
  const select = screen.getByLabelText('Tour comparé') as HTMLSelectElement
  const other = [...select.options].find((o) => o.value && o.value !== select.value)!.value
  fireEvent.change(select, { target: { value: other } })
  expect(follow.checked).toBe(false)
  await waitFor(() => expect(screen.getByTestId('traces-summary').textContent).toContain(`Tour ${other}`))
})

test('no_trace_says_how_to_record_them', async () => {
  const none: TraceSource = {
    sessions: () => Promise.resolve([{ id: 'demo_RACE', kind: 'race', track: 'Demo Circuit', started_at_ms: 0, laps: 0 }]),
    laps: () => Promise.resolve([{ lap: 3, driver_name: 'max', lap_time: 100, invalidated: false, avg_speed_kmh: 190, sample_count: 0, has_samples: false }]),
    lap: () => Promise.reject(new Error('pas de trace')),
  }
  setup(none)
  expect(await screen.findByText(/Enregistrer les tours/)).toBeTruthy()
})
