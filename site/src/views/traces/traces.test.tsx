import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue, type TraceSource } from '../../dashboard/context'
import { vi } from 'vitest'
import { DEMO_MEMBERS, demoSnapshot, demoTraces, demoTraining } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import TracesView from '../TracesView'

beforeEach(() => localStorage.clear())

function setup(traces?: TraceSource, onTrack = true) {
  const store = createLiveStore()
  if (onTrack) store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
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
  // The demo circuit has six corners, the most expensive first.
  const rows = within(screen.getByRole('list', { name: 'Virages' })).getAllByRole('button')
  expect(rows).toHaveLength(6)
  const losses = rows.map((r) => {
    const [, sign, s] = /([+−±])(\d\.\d\d) s$/.exec(r.textContent!)!
    return Number(s) * (sign === '−' ? -1 : 1)
  })
  expect(losses).toEqual([...losses].sort((a, b) => b - a))
  expect(losses[0]).toBeGreaterThan(0)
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

test('clicking_a_corner_frames_it_and_moves_the_cursor_there', async () => {
  setup()
  await screen.findByTestId('traces-summary')
  const slider = screen.getByRole('slider', { name: 'Curseur le long du tour' })
  expect(slider.getAttribute('aria-valuenow')).toBe('0')
  fireEvent.click(within(screen.getByRole('list', { name: 'Virages' })).getByRole('button', { name: /^V3/ }))
  // The third corner of the demo is at 40 % of 5400 m.
  await waitFor(() => expect(Math.abs(Number(slider.getAttribute('aria-valuenow')) - 2160)).toBeLessThan(60))
  expect(Number(slider.getAttribute('aria-valuemin'))).toBeGreaterThan(1000)
  fireEvent.click(screen.getByRole('button', { name: 'Voir le tour entier' }))
  expect(slider.getAttribute('aria-valuemin')).toBe('0')
})

test('the_cursor_moves_with_the_keyboard', async () => {
  setup()
  await screen.findByTestId('traces-summary')
  const slider = screen.getByRole('slider', { name: 'Curseur le long du tour' })
  fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true })
  expect(slider.getAttribute('aria-valuenow')).toBe('50')
  expect(screen.getByTestId('trace-readout').textContent).toContain('à 50 m')
})

test('channels_are_added_and_remembered_and_a_wheel_can_be_compared', async () => {
  setup()
  await screen.findByTestId('traces-summary')
  fireEvent.click(screen.getByRole('button', { name: 'Hauteur de caisse' }))
  expect(screen.getByLabelText('Hauteur de caisse, arrière droit')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Avant droit' }))
  expect(screen.queryByLabelText('Hauteur de caisse, arrière droit')).toBeNull()
  expect(screen.getByLabelText('Hauteur de caisse, référence')).toBeTruthy()
  expect(JSON.parse(localStorage.getItem('nmfs.prefs')!).channels).toContain('ride_height')
})

test('a_channel_the_game_left_empty_says_so', async () => {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
  const demo = demoTraces(store)
  setup({ ...demo, lap: async (s, n) => {
    const u = await demo.lap(s, n)
    return { ...u, samples: u.samples.map((p) => ({ ...p, drag: 0 })) }
  } })
  await screen.findByTestId('traces-summary')
  fireEvent.click(screen.getByRole('button', { name: 'Traînée' }))
  expect(screen.getByText(/Pas de donnée/)).toBeTruthy()
  expect(screen.queryByLabelText('Traînée, tour comparé')).toBeNull()
})

const recorded = () => {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
  return demoTraces(store)
}

test('without_a_session_on_track_the_last_recorded_one_opens', async () => {
  setup(recorded(), false)
  expect((await screen.findByTestId('traces-summary')).textContent).toMatch(/Tour \d+/)
  expect(screen.queryByText('Séance en cours')).toBeNull()
})

test('a_single_recorded_lap_is_shown_on_its_own', async () => {
  const demo = recorded()
  setup({ ...demo, laps: async (s) => (await demo.laps(s)).slice(0, 1) })
  expect((await screen.findByTestId('traces-summary')).textContent).toContain("Pas encore d'autre tour")
})

test('a_failed_load_can_be_retried', async () => {
  const demo = recorded()
  let down = true
  setup({ ...demo, lap: (s, n) => (down ? Promise.reject(new Error('500')) : demo.lap(s, n)) })
  const again = await screen.findByRole('button', { name: 'Réessayer' })
  down = false
  fireEvent.click(again)
  expect(await screen.findByTestId('traces-summary')).toBeTruthy()
})

test('a_new_lap_keeps_the_view_and_a_failed_change_says_so', async () => {
  const demo = recorded()
  let down = false
  setup({ ...demo, lap: (s, n) => (down ? Promise.reject(new Error('500')) : demo.lap(s, n)) })
  await screen.findByTestId('traces-summary')
  const slider = screen.getByRole('slider', { name: 'Curseur le long du tour' })
  fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true })
  const select = screen.getByLabelText('Tour comparé') as HTMLSelectElement
  const [a, b] = [...select.options].map((o) => o.value).filter((v) => v && v !== select.value)
  fireEvent.change(select, { target: { value: a } })
  await waitFor(() => expect(screen.getByTestId('traces-summary').textContent).toContain(`Tour ${a}`))
  expect(screen.getByRole('slider', { name: 'Curseur le long du tour' })).toBe(slider)
  expect(slider.getAttribute('aria-valuenow')).toBe('50')
  down = true
  fireEvent.change(select, { target: { value: b } })
  expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeTruthy()
})

test('on_a_friends_screen_my_own_sessions_are_marked', async () => {
  const samples = demoTraces(createLiveStore())
  const session = { kind: 'race', track: 'Demo Circuit', started_at_ms: 0, laps: 1 }
  const lap = { lap: 1, driver_name: 'x', lap_time: 100, invalidated: false, avg_speed_kmh: 190, sample_count: 1, has_samples: true }
  setup({
    ...samples,
    sessions: () => Promise.resolve([{ ...session, id: 'seul_RACE_1' }, { ...session, id: 'moi~seul_RACE_1', mine: true }]),
    laps: (id) => Promise.resolve([{ ...lap, driver_name: id.startsWith('moi~') ? 'Moi' : 'Léa' }]),
  }, false)
  const pick = (await screen.findByLabelText('Séance de référence')) as HTMLSelectElement
  const label = (id: string) => [...pick.options].find((o) => o.value === id)!.textContent!
  expect(label('moi~seul_RACE_1')).toMatch(/^Moi · /)
  expect(label('seul_RACE_1')).not.toMatch(/Moi/)
  fireEvent.change(pick, { target: { value: 'moi~seul_RACE_1' } })
  await waitFor(() => expect((screen.getByLabelText('Tour de référence') as HTMLSelectElement).textContent).toContain('Moi'))
})

test('the_lap_on_screen_is_exported', async () => {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
  const keepFile = vi.fn((name: string, data: Blob) => { void data; return Promise.resolve(name.replace(/(\.\w+)$/, ' 2$1')) })
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: [], editStrategy: () => {}, traces: demoTraces(store), training: demoTraining(store), keepFile }
  render(<DashboardContext.Provider value={value}><TracesView /></DashboardContext.Provider>)
  const lap = /Tour (\d+)/.exec((await screen.findByTestId('traces-summary')).textContent!)![1]!
  fireEvent.click(screen.getByRole('button', { name: 'Exporter en CSV' }))
  // Named as it was kept: another had the name.
  expect(await screen.findByText(new RegExp(`tour ${lap} .* 2\\.csv » est dans Téléchargements`))).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Exporter pour MoTeC' }))
  await waitFor(() => expect(keepFile).toHaveBeenCalledTimes(2))
  const [name, data] = keepFile.mock.calls[1]!
  expect(name).toMatch(new RegExp(`tour ${lap} \\d-\\d\\d\\.\\d{3}\\.ld$`))
  // The car, in its place in the file.
  const at = new Uint8Array(await data.arrayBuffer()).slice(222, 286)
  expect(String.fromCharCode(...at).replaceAll('\0', '')).toBe((await demoTraining(store).load('')).runs[0]!.vehicle)
})

test('an_export_that_failed_is_said', async () => {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: [], editStrategy: () => {}, traces: demoTraces(store), keepFile: () => Promise.reject(new Error('Dossier Téléchargements introuvable')) }
  render(<DashboardContext.Provider value={value}><TracesView /></DashboardContext.Provider>)
  fireEvent.click(await screen.findByRole('button', { name: 'Exporter en CSV' }))
  expect(await screen.findByText('Pas enregistré : Dossier Téléchargements introuvable')).toBeTruthy()
})
