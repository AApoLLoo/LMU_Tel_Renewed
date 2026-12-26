// The other parts of Entraînement: the ideal lap, the progress, the room on the disk, and the guided test.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { vi } from 'vitest'
import type { LapSummary } from '../../api/client'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { DrivenRun, LapRecord, LapSample, Run, SetupValue, Storage } from '../../protocol'
import TrainingView from '../TrainingView'

beforeEach(() => localStorage.clear())

function show(over: Partial<DashboardValue>, session: string | null = 's') {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500), session: session ? { session_id: session, kind: 'practice', track: 'Spa', started_at_ms: 0 } : null, laps: [] }, 0)
  const value: DashboardValue = {
    store, team: { id: 'seul', role: 'leader' }, members: ['max'], me: 'max', editStrategy: () => {},
    training: { load: () => Promise.resolve({ laps: [], runs: [] }), say: () => Promise.resolve(), tests: () => Promise.resolve([]), addTest: () => Promise.resolve([]), setTest: () => Promise.resolve([]), removeTest: () => Promise.resolve([]) },
    ...over,
  }
  render(<DashboardContext.Provider value={value}><TrainingView /></DashboardContext.Provider>)
  return store
}
const part = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

/** Two corners, at 1000 and 2000 m, each at its own speed. */
const samples = (first: number, second: number) => Array.from({ length: 301 }, (_, i) => {
  const d = i * 10
  const [at, min] = d < 1500 ? [1000, first] : [2000, second]
  return { distance_m: d, speed_kmh: Math.abs(d - at) < 200 ? min + ((200 - min) * Math.abs(d - at)) / 200 : 200, throttle: 1, brake: 0, x: d, z: 0, gear: 3, steering: 0 } as LapSample
})
const seconds = (s: LapSample[]) => s.slice(1).reduce((t, b, i) => t + ((b.distance_m - s[i]!.distance_m) * 7.2) / (b.speed_kmh + s[i]!.speed_kmh), 0)

describe('ideal lap', () => {
  const LAPS: Record<number, LapSample[]> = { 3: samples(100, 60), 5: samples(90, 80), 7: samples(120, 120) }
  const summary = (lap: number, over: Partial<LapSummary> = {}): LapSummary => ({ lap, driver_name: 'max', lap_time: seconds(LAPS[lap]!), invalidated: false, avg_speed_kmh: 180, sample_count: 301, has_samples: true, ...over })
  const traces = (laps: LapSummary[]) => ({
    sessions: () => Promise.resolve([{ id: 's', kind: 'practice', track: 'Spa', started_at_ms: 0, laps: laps.length }, { id: 'old', kind: 'race', track: 'Monza', started_at_ms: 0, laps: 0 }]),
    laps: () => Promise.resolve(laps),
    lap: vi.fn((_: string, lap: number) => Promise.resolve({ session_id: 's', lap, driver_name: 'max', lap_time: seconds(LAPS[lap]!), invalidated: false, avg_speed_kmh: 180, samples: LAPS[lap]! })),
  })

  test('shows_where_there_is_time_left', async () => {
    const openLaps = vi.fn()
    // The deleted lap would have been the best one.
    const source = traces([summary(3), summary(5), summary(7, { invalidated: true })])
    show({ traces: source, openLaps })
    part('Tour idéal')
    const rows = (await screen.findAllByRole('row')).slice(1)
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['Virage 1 à 1000 m'])
    expect(rows[0]!.textContent).toContain('10 km/h de moins au point de corde')
    expect(document.body.textContent).toContain('Meilleur tour (5)')
    expect(source.lap.mock.calls.map((c) => c[1]).sort()).toEqual([3, 5])
    fireEvent.click(screen.getByRole('button', { name: 'Comparer le virage 1 avec le tour 3' }))
    expect(openLaps).toHaveBeenCalledWith({ lap: { session: 's', lap: 5 }, reference: { session: 's', lap: 3 } })
  })

  test('each_driver_has_their_own', async () => {
    show({ traces: traces([summary(3, { driver_name: 'lea' }), summary(5)]) })
    part('Tour idéal')
    // One lap each: nothing to put together.
    expect(await screen.findByText(/au moins deux tours valides/)).toBeTruthy()
    expect((screen.getByLabelText('Pilote') as HTMLSelectElement).value).toBe('max')
  })

  test('says_what_is_missing', async () => {
    show({ traces: traces([]) })
    part('Tour idéal')
    expect(await screen.findByText(/« Enregistrer les tours »/)).toBeTruthy()
  })
})

const driven = (day: string, laps_s: number[], over: Partial<DrivenRun> = {}): DrivenRun => ({
  session_id: day, track: 'Spa', kind: 'practice', at_ms: new Date(`${day}T21:00`).getTime(), driver: 'max', laps_s, first_lap: 0, vehicle: 'NMFS #59', class: 'GT3',
  compound: null, fuel_l: null, wetness: 0, setup: [], left_s: null, name: '', note: '', test_id: null, ...over,
})

test('progress_month_after_month', async () => {
  const all = [
    driven('2026-12-05', [138.5, 138.7, 138.6, 138.5, 138.9]), driven('2026-11-20', [139.25]), driven('2026-12-06', [150], { wetness: 0.5 }),
    driven('2026-10-02', [120], { track: 'Monza' }), driven('2026-12-07', [137], { driver: 'lea' }),
  ]
  show({ driven: () => Promise.resolve(all) })
  part('Progrès')
  const rows = async () => (await screen.findAllByRole('row')).slice(1).map((r) => [...r.children].map((c) => c.textContent))
  expect(await rows()).toEqual([['décembre 2026', '2:18.500', '−0.750 s', '0.10 s', '5'], ['novembre 2026', '2:19.250', '—', '—', '1']])
  expect(screen.getByLabelText('Meilleur tour de chaque journée')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Circuit et voiture'), { target: { value: 'Monza · NMFS' } })
  expect(await rows()).toEqual([['octobre 2026', '2:00.000', '—', '—', '1']])
  fireEvent.change(screen.getByLabelText('Pilote'), { target: { value: 'lea' } })
  expect((await rows())[0]![1]).toBe('2:17.000')
})

test('progress_says_when_there_is_none', async () => {
  let fail = true
  show({ driven: () => (fail ? Promise.reject(new Error('Serveur injoignable')) : Promise.resolve([driven('2026-12-06', [150], { wetness: 0.5 })])) })
  part('Progrès')
  const retry = await screen.findByRole('button', { name: 'Réessayer' })
  fail = false
  fireEvent.click(retry)
  expect(await screen.findByText(/Aucun tour valide sur piste sèche/)).toBeTruthy()
})

describe('room on the disk', () => {
  const day = 86_400_000
  const now = Date.now()
  const data: Storage = { file_bytes: 21_504_000, sessions: [
    { id: 's', kind: 'practice', track: 'Spa', started_at_ms: now, laps: 12, bytes: 3_000_000 },
    { id: 'recent', kind: 'race', track: 'Monza', started_at_ms: now - 40 * day, laps: 30, bytes: 9_000_000 },
    { id: 'old', kind: 'practice', track: 'Fuji', started_at_ms: now - 200 * day, laps: 8, bytes: 2_400_000 },
    { id: 'lightened', kind: 'practice', track: 'Imola', started_at_ms: now - 300 * day, laps: 1, bytes: 90_000 },
  ] }
  const room = () => {
    const storage = { read: () => Promise.resolve(data), trim: vi.fn(() => Promise.resolve({ ...data, file_bytes: 9_000_000 })), remove: vi.fn(() => Promise.resolve({ ...data, sessions: data.sessions.slice(1) })) }
    show({ storage })
    part('Mes données')
    return storage
  }

  test('says_what_each_session_weighs', async () => {
    room()
    const rows = (await screen.findAllByRole('row')).slice(1)
    expect(document.body.textContent).toContain('21.5 Mo')
    expect(rows.map((r) => r.children[2]!.textContent)).toEqual(['3.0 Mo', '9.0 Mo', '2.4 Mo', '90 Ko'])
    // The session on track cannot go.
    expect(within(rows[0]!).queryByRole('button')).toBeNull()
  })

  test('old_sessions_are_lightened_once_confirmed', async () => {
    const storage = room()
    fireEvent.click(await screen.findByRole('button', { name: 'Alléger' }))
    // Three months: only Fuji has something to give.
    const dialog = screen.getByRole('dialog', { name: 'Alléger 1 séance ?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    expect(storage.trim).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Âge des séances à alléger'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Alléger' }))
    const two = screen.getByRole('dialog', { name: 'Alléger 2 séances ?' })
    expect(two.textContent).toContain('sauf celle du meilleur tour valide')
    fireEvent.click(within(two).getByRole('button', { name: 'Alléger' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const before = (storage.trim.mock.calls as unknown as [number][])[0]![0]
    expect(before).toBeGreaterThan(now - 33 * day)
    expect(before).toBeLessThan(now - 27 * day)
    expect(document.body.textContent).toContain('9.0 Mo')
  })

  test('a_session_goes_once_confirmed', async () => {
    const storage = room()
    fireEvent.click(await screen.findByRole('button', { name: /^Effacer Course, Monza/ }))
    expect(storage.remove).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Effacer' }))
    await waitFor(() => expect(storage.remove).toHaveBeenCalledWith('recent'))
  })

  test('says_when_it_was_not_done', async () => {
    const storage = room()
    storage.remove.mockImplementation(() => Promise.reject(new Error('Serveur injoignable')))
    fireEvent.click(await screen.findByRole('button', { name: /^Effacer Course, Monza/ }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Effacer' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Serveur injoignable')
  })
})

test('parts_only_where_there_is_something_to_show', () => {
  show({})
  expect(screen.queryByRole('group', { name: "Parties de l'entraînement" })).toBeNull()
})

describe('guided test', () => {
  const wing = (value: number, camber = 4): SetupValue[] => [
    { key: 'VM_REAR_WING', value, min: 0, max: 9, text: `${value} deg` },
    ...(['FL', 'FR'] as const).map((w) => ({ key: `WM_CAMBER-W_${w}`, value: camber, min: 0, max: 9, text: `-${camber}` })),
  ]
  const run = (first_lap: number, setup: SetupValue[]): Run => ({ session_id: 's', first_lap, vehicle: 'NMFS #59', class: 'GT3', compound: 'Medium', fuel_l: 50, wetness: 0, setup, left_s: null, name: '', note: '', test_id: null })
  const lap = (n: number, lap_time: number, out = false): LapRecord => ({ session_id: 's', lap: n, driver: 'max', lap_time, fuel_used: 3, ve_used: null, invalidated: false, pit_lap: out, sectors_s: [null, null, null], tyre_wear: [1, 1, 1, 1], stationary_s: null })
  const laps = (from: number, n: number, time: number) => [lap(from, 150, true), ...Array.from({ length: n }, (_, i) => lap(from + 1 + i, time + (i % 2) * 0.1))]

  test('from_the_reference_to_the_verdict', async () => {
    let data: { laps: LapRecord[]; runs: Run[] } = { laps: laps(1, 3, 138.5), runs: [run(1, wing(1))] }
    const store = show({ training: { load: () => Promise.resolve(data), say: () => Promise.resolve(), tests: () => Promise.resolve([]), addTest: () => Promise.resolve([]), setTest: () => Promise.resolve([]), removeTest: () => Promise.resolve([]) } })
    const env = (setup: SetupValue[]) => act(() => store.apply({ t: 'env', ...demoSnapshot(4500).env!, setup }, 0))
    const next = async (d: typeof data) => { data = d; await act(async () => { store.apply({ t: 'run_started', session_id: 's', first_lap: d.laps.length }, 0) }) }
    const said = (what: string | RegExp) => waitFor(() => expect(within(screen.getByRole('region', { name: 'Essai guidé' })).getByRole('status').textContent).toMatch(what), { timeout: 2000 })

    fireEvent.click(await screen.findByRole('button', { name: 'Commencer' }))
    await said('3 tours propres sur 5')
    env(wing(1))
    await next({ laps: laps(1, 5, 138.5), runs: [run(1, wing(1))] })
    await said(/Référence prise.*change un seul réglage/)
    // Two at once: which one to put back is said.
    env(wing(2, 6))
    await said(/2 réglages ont changé/)
    expect(screen.getByText('Carrossage, avant : remets -4 (là : -6)')).toBeTruthy()
    env(wing(2))
    await said(/Aileron arrière : 1 deg → 2 deg.*sors des stands/)
    const first = laps(1, 5, 138.5)
    await next({ laps: [...first, ...laps(7, 2, 138)], runs: [run(1, wing(1)), run(7, wing(2))] })
    await said('2 tours propres sur 5')
    await next({ laps: [...first, ...laps(7, 5, 138)], runs: [run(1, wing(1)), run(7, wing(2))] })
    await said('Aileron arrière : 0.50 s de mieux au tour.')
    // Kept, it is the reference of the next one, also after the page is opened again.
    fireEvent.click(screen.getByRole('button', { name: 'Garder ce réglage' }))
    await said(/Référence prise : « Série 2 »/)
    expect(JSON.parse(localStorage.getItem('nmfs.guided')!)).toEqual({ session: 's', from: 7, after: 7 })
    fireEvent.click(screen.getByRole('button', { name: 'Arrêter' }))
    expect(localStorage.getItem('nmfs.guided')).toBeNull()
  })

  test('going_back_keeps_the_reference', async () => {
    localStorage.setItem('nmfs.guided', JSON.stringify({ session: 's', from: 1, after: 1 }))
    const data = { laps: [...laps(1, 5, 138), ...laps(7, 5, 138.6)], runs: [run(1, wing(1)), run(7, wing(2))] }
    const store = show({ training: { load: () => Promise.resolve(data), say: () => Promise.resolve(), tests: () => Promise.resolve([]), addTest: () => Promise.resolve([]), setTest: () => Promise.resolve([]), removeTest: () => Promise.resolve([]) } })
    act(() => store.apply({ t: 'env', ...demoSnapshot(4500).env!, setup: wing(1) }, 0))
    expect(await screen.findByText('Aileron arrière : 0.60 s de perdu au tour.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Revenir en arrière' }))
    expect(JSON.parse(localStorage.getItem('nmfs.guided')!)).toEqual({ session: 's', from: 1, after: 7 })
    expect(await screen.findByText(/Référence prise : « Série 1 »/)).toBeTruthy()
  })

  test('another_session_starts_again', async () => {
    localStorage.setItem('nmfs.guided', JSON.stringify({ session: 'other', from: 1, after: 1 }))
    show({})
    expect(await screen.findByRole('button', { name: 'Commencer' })).toBeTruthy()
  })
})
