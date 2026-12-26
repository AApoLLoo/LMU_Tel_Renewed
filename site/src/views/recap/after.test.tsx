import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { createLiveStore } from '../../live/store'
import type { FieldLap, Ghost, LapRecord, RaceRecord, SeasonSession } from '../../protocol'
import RecapView from '../RecapView'
import { WallProvider } from '../wall/WallContext'

const car = (id: number, times: number[], pit: number[] = [], dated = true): FieldLap[] => {
  let at = 60
  return times.map((t, i) => ({ vehicle_id: id, vehicle: `Auto ${id}`, driver: `Pilote ${id}`, class: id === 9 ? 'Hyper' : 'GT3', lap: i + 1, lap_time: t, pit: pit.includes(i + 1), sectors_s: [null, null, null], end_s: dated ? (at += t) : null }))
}
const own = (lap: number, lap_time: number): LapRecord => ({ session_id: 'spa', lap, driver: 'max', lap_time, fuel_used: null, ve_used: null, invalidated: false, pit_lap: lap === 4, sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: 30 })
const mine = [100, 101, 102, 130, 99, 100, 100, 100]
const record = (id = 'spa', dated = true): RaceRecord => ({
  session: { session_id: id, kind: 'race', track: id, started_at_ms: new Date(2026, 5, 7, 20).getTime() },
  laps: mine.map((t, i) => own(i + 1, t)), stints: [{ driver: 'max', first_lap: 1, last_lap: 4, laps: 4 }, { driver: 'max', first_lap: 5, last_lap: 8, laps: 4 }],
  // They pass us while we stop.
  field: { laps: [...car(1, mine, [4], dated), ...car(2, [102, 103, 104, 105, 100, 100, 100, 100], [], dated), ...car(9, Array<number>(8).fill(90), [], dated)], stops: [] },
  cautions: [{ from_s: 300, to_s: 400 }], plan: null, seal: null,
  result: { finish_status: 1, position: 3, class_position: 2, cars: 3, class_cars: 2, laps: 8, vehicle_id: 1, vehicle: 'Auto 1', class: 'GT3', ended_at_ms: 0 },
})
const kept = (r: RaceRecord, o: Partial<SeasonSession> = {}): SeasonSession => ({ ...r.session, drivers: [{ driver: 'max', laps: 8, driven_s: 7200 }], best_lap_s: 99, result: r.result, ...o })

function open(records: RaceRecord[], o: Partial<DashboardValue> = {}, sessions = records.map((r) => kept(r))) {
  const value: DashboardValue = {
    store: createLiveStore(), team: { id: 'seul', role: null }, members: ['max'], editStrategy: () => {},
    races: { season: () => Promise.resolve(sessions), load: (id) => Promise.resolve(records.find((r) => r.session.session_id === id)!) }, ...o,
  }
  return render(<DashboardContext.Provider value={value}><WallProvider><RecapView /></WallProvider></DashboardContext.Provider>)
}
const part = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const slider = () => screen.findByRole<HTMLInputElement>('slider', { name: 'Moment de la course' })
const order = () => within(screen.getByRole('list', { name: 'Classement' })).getAllByRole('listitem').map((li) => li.textContent)

test('a_visitor_only_sees_the_session', () => {
  open([], { races: undefined })
  expect(screen.queryByRole('button', { name: 'Revoir' })).toBeNull()
  expect(screen.getByText(/Le résumé se remplit/)).toBeTruthy()
})

test('a_race_runs_again_from_any_moment', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    open([record()])
    part('Revoir')
    const s = await slider()
    fireEvent.change(s, { target: { value: '260' } })
    fireEvent.click(screen.getByRole('button', { name: 'Toutes' }))
    expect(order()[0]).toMatch(/Pilote 9/)
    fireEvent.click(screen.getByRole('button', { name: 'Ma classe' }))
    expect(order().map((l) => /Pilote \d/.exec(l!)![0])).toEqual(['Pilote 1', 'Pilote 2'])
    fireEvent.click(screen.getByRole('button', { name: '×60' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lecture' }))
    await act(() => vi.advanceTimersByTimeAsync(2000))
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    const at = Number(s.value)
    expect(at).toBeGreaterThan(260 + 100)
    expect(at).toBeLessThan(260 + 140)
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(Number(s.value)).toBe(at)
    // Space plays, and stops at the end.
    fireEvent.click(screen.getByRole('button', { name: '×300' }))
    fireEvent.keyDown(window, { key: ' ' })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(s.value).toBe(s.max)
    expect(s.getAttribute('aria-valuetext')).toMatch(/^00:13:52/)
    expect(screen.getByRole('button', { name: 'Lecture' })).toBeTruthy()
    // Pilote 2 went by during our stop.
    expect(order()[0]).toMatch(/Pilote 2/)
    // From the end, it starts again.
    fireEvent.keyDown(window, { key: ' ' })
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(Number(s.value)).toBeLessThan(260)
  } finally {
    vi.useRealTimers()
  }
})

test('a_key_moment_is_one_click_away', async () => {
  open([record()])
  part('Revoir')
  const s = await slider()
  const lost = within(screen.getByRole('list', { name: 'Moments clés' })).getByRole('button', { name: /Place perdue face à Pilote 2/ })
  expect(lost.textContent).toMatch(/pendant notre arrêt/)
  fireEvent.click(lost)
  // 20 s before our lap 4 ends.
  expect(Number(s.value)).toBeCloseTo(60 + 433 - 20, 0)
})

test('typing_a_space_in_a_control_does_not_play', async () => {
  open([record()])
  part('Revoir')
  await slider()
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Course' }), { key: ' ' })
  expect(screen.getByRole('button', { name: 'Lecture' })).toBeTruthy()
})

test('a_race_kept_without_its_times_says_so', async () => {
  open([record('spa', false)])
  part('Revoir')
  expect(await screen.findByText(/heures de passage de cette course n’ont pas été gardées/)).toBeTruthy()
  expect(screen.queryByRole('slider')).toBeNull()
})

test('without_a_race_the_page_waits_for_one', async () => {
  open([])
  part('Revoir')
  expect(await screen.findByText(/Aucune course gardée/)).toBeTruthy()
  part('Saison')
  expect(await screen.findByText(/Aucune séance gardée/)).toBeTruthy()
})

test('what_does_not_come_can_be_asked_again', async () => {
  let fail = true
  const races = { season: () => (fail ? Promise.reject(new Error('non')) : Promise.resolve([kept(record())])), load: () => Promise.resolve(record()) }
  open([], { races })
  part('Revoir')
  fail = false
  fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }))
  expect(await slider()).toBeTruthy()
})

test('the_season_and_its_races', async () => {
  const [a, b] = [record('spa'), { ...record('monza'), session: { ...record('monza').session, started_at_ms: new Date(2026, 7, 7, 20).getTime() } }]
  open([a, b], {}, [kept(a), kept(b), kept(a, { session_id: 'old', track: 'Le Mans', result: null, started_at_ms: new Date(2025, 5, 7).getTime() })])
  part('Saison')
  const stat = async (label: string) => (await screen.findByText(label)).parentElement!.textContent
  expect(await stat('Au volant')).toContain('4 h 00')
  expect(await stat('Courses finies')).toContain('2 sur 2')
  expect(await stat('Podiums de classe')).toContain('2')
  // The latest race first, and one click opens it.
  const rows = () => within(screen.getByRole('table', { name: 'Courses de 2026' })).getAllByRole('row').slice(1)
  expect(rows().map((r) => /spa|monza/.exec(r.textContent)![0])).toEqual(['monza', 'spa'])
  fireEvent.click(screen.getByRole('button', { name: '2025' }))
  expect(screen.getByText(/1 course sans résultat gardé/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '2026' }))
  fireEvent.click(within(rows()[1]!).getByRole('button', { name: /Revoir/ }))
  await slider()
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Course' }).value).toBe('spa')
})

test('points_between_friends_come_from_the_paddock', async () => {
  const ghost = (id: string, of: string | null, name: string, lap_time_s: number): Ghost => ({ id, of, pc: name, name, track: 'Spa', class: 'GT3', vehicle: 'Auto', lap_time_s, at_ms: new Date(2026, 5, 1).getTime(), gone: false })
  open([record()], { ghosts: () => Promise.resolve({ me: 'Max', ghosts: [ghost('a', null, 'Max', 130), ghost('b', 'a', 'Léa', 129)], coming: [], problem: null }) })
  part('Saison')
  const list = await screen.findByRole('list', { name: 'Points entre amis' })
  expect(within(list).getAllByRole('listitem').map((l) => l.textContent)).toEqual([expect.stringMatching(/Léa.*1 point/), expect.stringMatching(/Max.*0 point/)])
})

describe('the_picture', () => {
  const texts: string[] = []
  beforeEach(() => {
    texts.length = 0
    const known: Record<string, unknown> = { measureText: (t: string) => ({ width: t.length * 10 }), fillText: (t: string) => texts.push(t) }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy(known, { get: (o, k) => o[k as string] ?? (() => {}), set: () => true }) as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['png'], { type: 'image/png' })))
  })
  afterEach(() => vi.restoreAllMocks())

  test('is_drawn_then_kept_on_this_pc', async () => {
    const keepFile = vi.fn((name: string) => Promise.resolve(name))
    open([record()], { keepFile })
    part('Saison')
    fireEvent.click(await screen.findByRole('button', { name: /Image/ }))
    expect(await screen.findByRole('dialog', { name: 'Image à partager' })).toBeTruthy()
    await waitFor(() => expect(texts).toEqual(expect.arrayContaining(['spa', '07/06/2026', 'P2', 'sur 2 en GT3 · P3 sur 3 au général', '1:39.000'])))
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText(/est dans Téléchargements/)).toBeTruthy()
    expect(keepFile).toHaveBeenCalledWith('NMFS spa 07-06-2026.png', expect.any(Blob))
  })

  test('goes_to_the_clipboard_or_says_why_not', async () => {
    const write = vi.fn(() => Promise.resolve())
    vi.stubGlobal('ClipboardItem', class { constructor(public data: unknown) {} })
    vi.stubGlobal('navigator', { ...navigator, clipboard: { write } })
    try {
      open([record()])
      part('Saison')
      fireEvent.click(await screen.findByRole('button', { name: /Image/ }))
      fireEvent.click(await screen.findByRole('button', { name: 'Copier l’image' }))
      expect(await screen.findByText(/Colle-la dans Discord/)).toBeTruthy()
      write.mockImplementation(() => Promise.reject(new Error('non')))
      fireEvent.click(screen.getByRole('button', { name: 'Copier l’image' }))
      expect(await screen.findByText(/Copie refusée/)).toBeTruthy()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
