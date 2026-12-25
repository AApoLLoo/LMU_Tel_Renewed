import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import type { LapSummary } from '../../api/client'
import { DashboardContext, type DashboardValue, type TrainingSource } from '../../dashboard/context'
import { DashboardShell } from '../../dashboard/DashboardShell'
import { DEMO_MEMBERS, demoSnapshot, demoTraces, demoTraining } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { LapRecord, PracticeTest, Run } from '../../protocol'
import type { RacePlan } from '../../strategy/plan'
import TrainingView from '../TrainingView'

beforeEach(() => localStorage.clear())

const lap = (n: number, lap_time: number, over: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 's', lap: n, driver: 'max', lap_time, fuel_used: 3.1, ve_used: null, invalidated: false, pit_lap: false,
  sectors_s: [null, null, null], tyre_wear: [1 - n * 0.01, 1 - n * 0.01, 1 - n * 0.012, 1 - n * 0.012], stationary_s: null, ...over,
})
const run = (first_lap: number, over: Partial<Run> = {}): Run => ({
  session_id: 's', first_lap, vehicle: 'NMFS #59', class: 'GT3', compound: 'Medium', fuel_l: 50, wetness: 0, setup: [], left_s: null, name: '', note: '', test_id: null, ...over,
})
/** Two runs of six laps on Spa: the first around 138.4, the second `faster` seconds quicker. */
const twoRuns = (faster: number) => {
  const around = (n: number) => [0, -0.2, 0.2, 0, -0.2, 0.2][n % 6]!
  const first = Array.from({ length: 6 }, (_, i) => lap(i + 1, 138.4 + around(i)))
  const second = Array.from({ length: 7 }, (_, i) => lap(i + 7, 138.4 - faster + around(i), { pit_lap: i === 0 }))
  return { laps: [...first, ...second], runs: [run(0, { name: 'Base' }), run(7, { name: 'Aileron +1' })] }
}
const summary = (n: number, has_samples = true): LapSummary => ({ lap: n, driver_name: 'max', lap_time: 138, invalidated: false, avg_speed_kmh: 180, sample_count: 1, has_samples })
const planned = (over: Partial<PracticeTest> = {}): PracticeTest => ({ id: 1, goal: 'long_run', name: 'Relais long', laps: 15, state: 'todo', ...over })

function setup({ data = twoRuns(0.5), tests = [] as PracticeTest[], traced = true, over = {} as Partial<DashboardValue>, src = {} as Partial<TrainingSource> } = {}) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500), session: { session_id: 's', kind: 'practice', track: 'Spa', started_at_ms: 0 }, laps: data.laps }, 0)
  const training = {
    load: vi.fn(() => Promise.resolve(data)),
    say: vi.fn(() => Promise.resolve()),
    tests: vi.fn(() => Promise.resolve(tests)),
    addTest: vi.fn((t: Pick<PracticeTest, 'goal' | 'name' | 'laps'>) => Promise.resolve([...tests, planned({ id: 9, ...t })])),
    setTest: vi.fn((id: number, state: PracticeTest['state']) => Promise.resolve(tests.map((t) => (t.id === id ? { ...t, state } : t)))),
    removeTest: vi.fn((id: number) => Promise.resolve(tests.filter((t) => t.id !== id))),
    ...src,
  }
  const openLaps = vi.fn()
  const value: DashboardValue = {
    store, team: { id: 'seul', role: 'leader' }, members: ['max'], editStrategy: () => {}, training, openLaps,
    traces: {
      sessions: () => Promise.resolve([{ id: 's', kind: 'practice', track: 'Spa', started_at_ms: 0, laps: 13 }, { id: 'old', kind: 'practice', track: 'Monza', started_at_ms: 0, laps: 0 }]),
      laps: () => Promise.resolve(data.laps.map((l) => summary(l.lap, traced))),
      lap: () => Promise.reject(new Error('unused')),
    },
    ...over,
  }
  render(<DashboardContext.Provider value={value}><TrainingView /></DashboardContext.Provider>)
  return { store, training, openLaps }
}
const rows = async () => (await screen.findAllByRole('row', { name: /^Série/ }))
const verdict = async () => (await screen.findByTestId('verdict')).textContent!

test('lists_runs_with_stats', async () => {
  setup()
  const [first, second] = await rows()
  expect((within(first!).getByLabelText('Nom de la série 1') as HTMLInputElement).value).toBe('Base')
  expect(first!.textContent).toContain('2:18.4')
  expect(first!.textContent).toContain('± 0.2')
  expect(first!.textContent).toContain('3.1 L')
  expect(first!.textContent).toContain('1.2 %')
  expect(first!.textContent).toContain('Medium')
  expect(first!.textContent).toContain('50 L')
  // The lap that leaves the pits is not one of the clean ones.
  expect(second!.textContent).toMatch(/6 tours/)
  expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined|null/)
})

test('comparison_names_the_faster_run', async () => {
  setup()
  expect(await verdict()).toContain('« Aileron +1 » est plus rapide de 0.5 s au tour')
})

test('comparison_says_inconclusive', async () => {
  setup({ data: twoRuns(0.05) })
  expect(await verdict()).toMatch(/^Pas concluant/)
  expect(await verdict()).toContain('plus petit')
})

test('comparison_says_what_is_missing_or_different', async () => {
  const data = twoRuns(0.5)
  setup({ data: { laps: data.laps.slice(0, 10), runs: [data.runs[0]!, run(7, { fuel_l: 90, wetness: 0.4 })] } })
  const text = await verdict()
  expect(text).toContain('5 tours propres')
  expect(text).toContain('essence')
  expect(text).toContain('mouillée')
  expect(text).not.toContain('plus rapide')
  // Too few laps to talk about the gap.
  expect(text).not.toContain('plus petit')
})

test('picking_other_runs_compares_them', async () => {
  const data = twoRuns(0.5)
  setup({ data: { laps: [...data.laps, ...Array.from({ length: 7 }, (_, i) => lap(i + 14, 139, { pit_lap: i === 0 }))], runs: [...data.runs, run(14, { name: 'Dur' })] } })
  // The last two by default.
  expect(await verdict()).toContain('« Aileron +1 » est plus rapide')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Comparer la série 1' }))
  // The oldest choice leaves its place: the third run stays.
  expect((screen.getByRole('checkbox', { name: 'Comparer la série 2' }) as HTMLInputElement).checked).toBe(false)
  expect(await verdict()).toContain('« Base » est plus rapide')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Comparer la série 1' }))
  expect(screen.queryByTestId('verdict')).toBeNull()
})

test('best_laps_open_in_telemetry', async () => {
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'training' }))
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
  const value: DashboardValue = {
    store, team: { id: 'demo', role: 'leader' }, members: DEMO_MEMBERS.map((m) => m.username), editStrategy: () => {},
    traces: demoTraces(store), training: demoTraining(store),
  }
  render(<MemoryRouter><DashboardShell value={value} /></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: 'Voir les meilleurs tours' }))
  const text = (await screen.findByTestId('traces-summary')).textContent!
  const [, shown, ref] = /Tour (\d+).*référence : tour (\d+)/.exec(text)!.map(Number)
  const laps = store.getState().laps
  const best = (from: number, to: number) => laps.filter((l) => l.lap > from && l.lap < to).sort((a, b) => a.lap_time! - b.lap_time!)[0]!.lap
  expect([ref, shown]).toEqual([best(25, 36), best(37, 48)])
  expect((screen.getByLabelText('Suivre le dernier tour') as HTMLInputElement).checked).toBe(false)
  // Coming back later, telemetry follows the last lap as usual.
  fireEvent.click(screen.getByRole('tab', { name: 'Direct' }))
  await waitFor(() => expect(screen.queryByTestId('traces-summary')).toBeNull())
  fireEvent.click(screen.getByRole('tab', { name: 'Télémétrie' }))
  expect((await screen.findByLabelText('Suivre le dernier tour') as HTMLInputElement).checked).toBe(true)
}, 20_000)

test('best_laps_without_a_trace_say_how_to_record_them', async () => {
  const { openLaps } = setup({ traced: false })
  fireEvent.click(await screen.findByRole('button', { name: 'Voir les meilleurs tours' }))
  expect((await screen.findByRole('alert')).textContent).toContain('« Enregistrer les tours »')
  expect(openLaps).not.toHaveBeenCalled()
})

const wing = (value: number, text: string) => [{ key: 'VM_REAR_WING', value, min: 0, max: 6, text }, { key: 'VM_FUEL_LEVEL', value: value * 10, min: 0, max: 100, text }]
const withSetups = (a: Run['setup'], b: Run['setup'], over: Partial<Run> = {}) => {
  const { laps, runs } = twoRuns(0.5)
  return { laps, runs: [{ ...runs[0]!, setup: a }, { ...runs[1]!, setup: b, ...over }] }
}

test('comparison_shows_setup_changes', async () => {
  setup({ data: withSetups(wing(1, '6.0 deg'), wing(2, '7.0 deg')) })
  const changes = await screen.findByRole('rowgroup', { name: 'Réglages changés' })
  expect(within(changes).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['Aileron arrière6.0 deg7.0 deg'])
})

test('comparison_says_when_the_setup_is_the_same_or_unknown', async () => {
  setup({ data: withSetups(wing(1, '6.0 deg'), wing(1, '6.0 deg')) })
  expect(await screen.findByText('Même setup dans les deux séries.')).toBeTruthy()
  cleanup()
  setup({ data: withSetups(wing(1, '6.0 deg'), []) })
  expect(await screen.findByText("Le setup d'une des deux séries n'a pas été relevé.")).toBeTruthy()
  cleanup()
  // Two cars: their settings have nothing to do with one another.
  setup({ data: withSetups(wing(1, '6.0 deg'), wing(2, '7.0 deg'), { vehicle: 'Autre #7' }) })
  await verdict()
  expect(screen.queryByText(/Même setup|Le setup d/)).toBeNull()
  expect(screen.queryByRole('rowgroup', { name: 'Réglages changés' })).toBeNull()
})

test('checked_runs_feed_the_strategy', async () => {
  const editStrategy = vi.fn()
  const openTab = vi.fn()
  setup({ over: { editStrategy, openTab } })
  const use = async () => (await screen.findByRole('button', { name: 'Utiliser pour la stratégie' })) as HTMLButtonElement
  // One run is enough: here the second.
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Comparer la série 1' }))
  fireEvent.click(await use())
  const plan = editStrategy.mock.calls[0]![1] as RacePlan
  expect(plan.measured).toMatchObject({ track: 'Spa', vehicle: 'NMFS #59', laps: 6, fuel_per_lap: 3.1, ve_per_lap: 0 })
  expect(plan.measured!.lap_time_s).toBeCloseTo(137.82, 2)
  expect(openTab).toHaveBeenCalledWith('stints')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Comparer la série 2' }))
  expect(screen.queryByRole('button', { name: 'Utiliser pour la stratégie' })).toBeNull()
})

test('too_few_laps_cannot_feed_the_strategy', async () => {
  const data = twoRuns(0.5)
  setup({ data: { laps: data.laps.slice(0, 3), runs: [data.runs[0]!] } })
  expect(((await screen.findByRole('button', { name: 'Utiliser pour la stratégie' })) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/au moins 5 tours propres au total/)).toBeTruthy()
})

test('running_test_shows_laps_done', async () => {
  const data = twoRuns(0.5)
  data.runs[1] = run(7, { test_id: 1 })
  setup({ data, tests: [planned({ state: 'done' }), planned({ id: 2, name: 'Qualif', laps: 5 })] })
  const test = await screen.findByRole('listitem', { name: 'Essai Relais long' })
  await waitFor(() => expect(test.textContent).toContain('6 / 15 tours'))
  // The run is named after its test until the driver gives it a name.
  expect((screen.getByLabelText('Nom de la série 2') as HTMLInputElement).placeholder).toBe('Relais long')
  expect(await verdict()).toContain('« Relais long »')
})

test('tests_are_added_chosen_and_removed', async () => {
  const { training } = setup({ tests: [planned()] })
  fireEvent.click(await screen.findByRole('button', { name: 'Choisir l\'essai Relais long' }))
  expect(training.setTest).toHaveBeenCalledWith(1, 'active')
  expect((await screen.findByRole('listitem', { name: 'Essai Relais long' })).textContent).toContain('prochaine sortie')
  fireEvent.click(screen.getByRole('button', { name: 'Ne plus choisir l\'essai Relais long' }))
  await waitFor(() => expect(training.setTest).toHaveBeenLastCalledWith(1, 'todo'))

  // Without a name, a test takes the one of what it looks for.
  fireEvent.change(screen.getByLabelText('But'), { target: { value: 'saving' } })
  fireEvent.change(screen.getByLabelText('Tours'), { target: { value: '7' } })
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter l\'essai' }))
  await waitFor(() => expect(training.addTest).toHaveBeenCalledWith({ goal: 'saving', name: 'Économie', laps: 7 }))
  expect(await screen.findByRole('listitem', { name: 'Essai Économie' })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Supprimer l\'essai Relais long' }))
  await waitFor(() => expect(training.removeTest).toHaveBeenCalledWith(1))
  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Essai Relais long' })).toBeNull())
})

test('note_is_saved_on_blur', async () => {
  const { training } = setup()
  const note = await screen.findByLabelText('Note de la série 2') as HTMLTextAreaElement
  fireEvent.focus(note)
  fireEvent.blur(note)
  expect(training.say).not.toHaveBeenCalled()
  fireEvent.focus(note)
  fireEvent.change(note, { target: { value: ' sous-vireur ' } })
  fireEvent.blur(note)
  expect(training.say).toHaveBeenCalledWith('s', 7, { note: 'sous-vireur' })
  await waitFor(() => expect(note.value).toBe('sous-vireur'))
  const name = screen.getByLabelText('Nom de la série 1') as HTMLInputElement
  fireEvent.focus(name)
  fireEvent.change(name, { target: { value: 'Départ' } })
  fireEvent.blur(name)
  expect(training.say).toHaveBeenLastCalledWith('s', 0, { name: 'Départ' })
  await waitFor(async () => expect(await verdict()).not.toContain('Base'))
})

test('a_note_that_was_not_saved_stays_on_screen', async () => {
  setup({ src: { say: () => Promise.reject(new Error('Serveur injoignable')) } })
  const note = await screen.findByLabelText('Note de la série 1') as HTMLTextAreaElement
  fireEvent.focus(note)
  fireEvent.change(note, { target: { value: 'survireur' } })
  fireEvent.blur(note)
  expect((await screen.findByRole('alert')).textContent).toContain('Serveur injoignable')
  expect(note.value).toBe('survireur')
})

test('a_new_run_or_lap_reads_the_session_again', async () => {
  const load = vi.fn(() => Promise.resolve(twoRuns(0.5)))
  const tests = vi.fn(() => Promise.resolve([]))
  const { store } = setup({ src: { load, tests } })
  await rows()
  const before = load.mock.calls.length
  act(() => store.apply({ t: 'run_started', session_id: 's', first_lap: 14 }, 0))
  await waitFor(() => expect(load.mock.calls.length).toBe(before + 1))
  expect(tests.mock.calls.length).toBe(2)
  act(() => store.apply({ t: 'lap', ...lap(14, 140) }, 0))
  await waitFor(() => expect(load.mock.calls.length).toBe(before + 2))
})

test('another_session_can_be_read', async () => {
  const { training } = setup()
  await rows()
  fireEvent.change(screen.getByLabelText('Séance'), { target: { value: 'old' } })
  await waitFor(() => expect(training.load).toHaveBeenLastCalledWith('old'))
})

test('a_friend_reads_the_runs_and_nothing_else', async () => {
  const data = twoRuns(0.5)
  data.runs[0]!.note = 'sous-vireur'
  const { training } = setup({ data, over: { readOnly: true } })
  const [first] = await rows()
  expect(first!.textContent).toContain('Base')
  expect(first!.textContent).toContain('sous-vireur')
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByText('Essais')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Utiliser pour la stratégie' })).toBeNull()
  expect(training.tests).not.toHaveBeenCalled()
})

test('empty_state_explains_what_to_do', async () => {
  setup({ data: { laps: [], runs: [] } })
  expect(await screen.findByText(/chaque sortie des stands/i)).toBeTruthy()
  expect(screen.queryByTestId('verdict')).toBeNull()
  // The tests are prepared before driving.
  expect(screen.getByRole('button', { name: 'Ajouter l\'essai' })).toBeTruthy()
})

test('says_when_the_server_does_not_answer', async () => {
  let fail = true
  setup({ src: { load: () => (fail ? Promise.reject(new Error('Serveur injoignable')) : Promise.resolve(twoRuns(0.5))) } })
  const retry = await screen.findByRole('button', { name: 'Réessayer' })
  fail = false
  fireEvent.click(retry)
  expect(await rows()).toHaveLength(2)
})

test('solo_opens_on_training', async () => {
  const shown = async () => {
    const store = createLiveStore()
    const { unmount } = render(<MemoryRouter><DashboardShell value={{ store, team: { id: 'seul', role: 'leader' }, members: [], editStrategy: () => {} }} /></MemoryRouter>)
    const name = (await screen.findByRole('tab', { selected: true })).textContent
    unmount()
    return name
  }
  expect(await shown()).toBe('Direct')
  localStorage.setItem('nmfs.solo', '1')
  expect(await shown()).toBe('Entraînement')
  // A race with the team or a friend's session starts on the race.
  for (const space of ['equipe', 'ami']) {
    localStorage.setItem('nmfs.solo', space)
    expect(await shown()).toBe('Direct')
  }
  localStorage.setItem('nmfs.solo', '1')
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'standings' }))
  expect(await shown()).toBe('Classement')
})
