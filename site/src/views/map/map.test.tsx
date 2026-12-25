import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { api } from '../../api/client'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { demoCircuit, demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Field } from '../../protocol'
import { mockFetch } from '../../test/fetch'
import { TrackMap } from './TrackMap'
import { bounds, lengths, loadSessionTrack, outlineAdd, outlineRuns, project, sectorRuns, shareAlong, type Outline, type Point } from './track'

afterEach(() => vi.unstubAllGlobals())

const circle = (n: number, r: number): Point[] =>
  Array.from({ length: n }, (_, i) => ({ x: r * Math.cos((i / n) * 2 * Math.PI), z: r * Math.sin((i / n) * 2 * Math.PI) }))

// A circle of radius r as a lap: one point per metre of the lap, with its distance along it.
const lapOf = (r: number) => {
  const length = Math.round(2 * Math.PI * r)
  return { length, at: (d: number) => ({ x: r * Math.cos((d / length) * 2 * Math.PI), z: r * Math.sin((d / length) * 2 * Math.PI), d }) }
}

test('outline_keeps_one_point_per_step_of_the_lap', () => {
  const lap = lapOf(500)
  const o = outlineAdd(new Map(), Array.from({ length: lap.length }, (_, d) => lap.at(d)))
  expect(o.size).toBe(Math.ceil(lap.length / 10))
  expect(outlineAdd(o, [lap.at(3)])).toBe(o)
  const { runs, closed } = outlineRuns(o, lap.length)
  expect(runs).toHaveLength(1)
  expect(closed).toBe(true)
})

test('outline_from_cars_spread_around_without_any_lap', () => {
  const lap = lapOf(500)
  let o: Outline = new Map()
  // 20 cars spread around the lap, 30 s of positions at 2 Hz, 60 m apart each update.
  for (let k = 0; k < 60; k++) o = outlineAdd(o, Array.from({ length: 20 }, (_, c) => lap.at(((c * lap.length) / 20 + k * 10) % lap.length)))
  expect(outlineRuns(o, lap.length).closed).toBe(true)
})

test('outline_gap_is_left_open_not_bridged', () => {
  const lap = lapOf(500)
  const known = Array.from({ length: lap.length }, (_, d) => lap.at(d)).filter((p) => p.d < 1000 || p.d > 1500)
  const { runs, closed } = outlineRuns(outlineAdd(new Map(), known), lap.length)
  expect(closed).toBe(false)
  // The two pieces either side of the hole, the one across the line joined into one.
  expect(runs).toHaveLength(1)
  expect(runs[0]![0]!.x).toBeCloseTo(lap.at(1500).x, -1)
})

test('outline_without_track_length_stays_open', () => {
  const lap = lapOf(500)
  const o = outlineAdd(new Map(), Array.from({ length: lap.length }, (_, d) => lap.at(d)))
  expect(outlineRuns(o, null).closed).toBe(false)
})

test('share_along_follows_the_drawing_not_the_lap_distance', () => {
  const path = circle(100, 500)
  const cum = lengths(path)
  expect(shareAlong(path, cum, path[50]!, 0.46)).toBeCloseTo(0.5)
  // Across the line, both ways.
  expect(shareAlong(path, cum, path[99]!, 0.01)).toBeCloseTo(0.99)
  expect(shareAlong(path, cum, path[1]!, 0.98)).toBeCloseTo(0.01)
})

test('project_keeps_aspect_ratio', () => {
  const b = bounds([{ x: 0, z: 0 }, { x: 200, z: 100 }])
  const a = project({ x: 0, z: 0 }, b, 100, 0)
  const c = project({ x: 200, z: 100 }, b, 100, 0)
  expect(Math.abs(c.x - a.x) / Math.abs(c.y - a.y)).toBeCloseTo(2)
  expect(Math.abs(c.x - a.x)).toBeCloseTo(100)
  // SVG y grows down: a larger z is higher on screen.
  expect(c.y).toBeLessThan(a.y)
})

test('loads_outline_from_last_recorded_lap', async () => {
  const samples = circle(400, 300).map((p, i) => ({ ...p, distance_m: i }))
  const calls = mockFetch((_m, path) =>
    path === '/api/sessions/s1/laps'
      ? [200, [{ lap: 3, has_samples: true, invalidated: false, lap_time: 100 }, { lap: 4, has_samples: true, invalidated: false, lap_time: 99 }, { lap: 5, has_samples: true, invalidated: true, lap_time: 98 }, { lap: 6, has_samples: false }]]
      : path === '/api/sessions/s1/laps/4' ? [200, { lap: 4, samples }] : path === '/api/sessions/s1/track' ? [200, []] : [404, { error: 'introuvable' }],
  )
  const track = await loadSessionTrack(api({ base: 'http://server.test', token: 'jwt' }), 's1')
  expect(calls.map((c) => new URL(c.url).pathname)).toEqual(['/api/sessions/s1/track', '/api/sessions/s1/laps', '/api/sessions/s1/laps/4'])
  expect(track!.points.length).toBe(400)
  expect(track!.points[7]).toMatchObject({ d: 7 })
  mockFetch((_m, path) => [200, path.endsWith('/track') ? [] : [{ lap: 2, has_samples: false }]])
  expect(await loadSessionTrack(api({ base: 'http://server.test', token: 'jwt' }), 's1')).toBeNull()
})

test('circuit_kept_by_the_server_comes_first', async () => {
  const outline = [{ x: 1, z: 2, d: 0 }, { x: 3, z: 4, d: 10 }, { x: 5, z: 6, d: 20 }]
  const calls = mockFetch((_m, path) => (path === '/api/sessions/s1/track' ? [200, { points: outline, pit: [[7, 8], [9, 10]], sectors_m: [5, 15] }] : [404, { error: 'introuvable' }]))
  expect(await loadSessionTrack(api({ base: 'http://server.test', token: 'jwt' }), 's1')).toEqual({ points: outline, pit: [{ x: 7, z: 8 }, { x: 9, z: 10 }], sectors: [5, 15] })
  expect(calls).toHaveLength(1)
  // A server from before the pit lane and the sectors answers with the outline alone.
  mockFetch((_m, path) => (path === '/api/sessions/s1/track' ? [200, outline] : [404, { error: 'introuvable' }]))
  expect(await loadSessionTrack(api({ base: 'http://server.test', token: 'jwt' }), 's1')).toEqual({ points: outline, pit: [], sectors: null })
})

test('sectors_share_the_lap_and_touch', () => {
  const o = outlineAdd(new Map(), Array.from({ length: 10 }, (_, i) => ({ x: i, z: 0, d: i * 10 })))
  expect(sectorRuns(o, [30, 70]).map((r) => r.map((p) => p.x))).toEqual([[0, 1, 2, 3], [3, 4, 5, 6, 7], [7, 8, 9, 0]])
})

test('pit_lane_and_sectors_drawn_with_their_flags', async () => {
  const field = demoSnapshot(4500).field!
  setup(() => Promise.resolve(demoCircuit()), { ...field, session: { ...field.session, game_phase: 5, sector_flags: [0, 1, 0] } })
  await waitFor(() => expect(screen.getByTestId('pit-lane').getAttribute('d')).toMatch(/^M/))
  const [s1, s2, s3] = [1, 2, 3].map((n) => screen.getByTestId(`sector-${n}`).getAttribute('stroke'))
  expect(s2).toBe('#fbbf24')
  expect(new Set([s1, s2, s3]).size).toBe(3)
  for (const name of ['S1', 'S2', 'S3']) expect(screen.getByText(name)).toBeTruthy()
})

test('circuit_asked_again_until_its_sectors_are_known', async () => {
  vi.useFakeTimers()
  try {
    const load = vi.fn().mockResolvedValueOnce({ ...demoCircuit(), sectors: null }).mockResolvedValue(demoCircuit())
    setup(load)
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(screen.getByTestId('track')).toBeTruthy()
    expect(screen.queryByTestId('sector-1')).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(90_000))
    expect(screen.getByTestId('sector-1')).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

function setup(loadTrack?: DashboardValue['loadTrack'], field: Field | null = demoSnapshot(4500).field) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500), field }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: [], editStrategy: () => {}, loadTrack }
  render(<DashboardContext.Provider value={value}><TrackMap /></DashboardContext.Provider>)
  return store
}

test('outline_drawn_from_loaded_track', async () => {
  setup(() => Promise.resolve(demoCircuit()))
  await waitFor(() => expect(screen.getByTestId('track').getAttribute('d')).toMatch(/Z$/))
})

test('circuit_drawn_before_any_car_drives', async () => {
  setup(() => Promise.resolve(demoCircuit()), null)
  await waitFor(() => expect(screen.getByTestId('track').getAttribute('d')).toMatch(/^M/))
  expect(screen.queryByText(/En attente|se dessine/)).toBeNull()
})

test('circuit_asked_again_until_it_is_there', async () => {
  vi.useFakeTimers()
  try {
    const load = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('réseau')).mockResolvedValue(demoCircuit())
    setup(load, null)
    expect(screen.getByText(/En attente/)).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(10_100))
    expect(screen.getByTestId('track')).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(load).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
  }
})

test('outline_drawn_from_the_field_without_any_lap', async () => {
  const store = setup(() => Promise.resolve(null))
  await waitFor(() => expect(screen.getByText(/se dessine/)).toBeTruthy())
  // The demo cars spread around the lap draw the whole circuit within a minute.
  for (let t = 4501; t < 4560; t++) act(() => store.apply({ t: 'field', ...demoSnapshot(t).field! }, t))
  expect(screen.getByTestId('track').getAttribute('d')).toMatch(/Z$/)
  expect(screen.queryByText(/se dessine/)).toBeNull()
})

test('class_legend_and_cars_in_pits_hollow', () => {
  const field = demoSnapshot(4500).field!
  const rival = field.vehicles.find((v) => !v.is_player)!
  setup(() => Promise.resolve(demoCircuit()), { ...field, vehicles: field.vehicles.map((v) => (v.id === rival.id ? { ...v, in_pits: true } : v)) })
  expect(screen.getByText('HY')).toBeTruthy()
  expect(screen.getByRole('button', { name: `${rival.driver} (aux stands)` }).querySelector('circle')!.getAttribute('fill')).toBe('none')
})

test('labels_only_player_and_selected', () => {
  setup(() => Promise.resolve(demoCircuit()))
  expect(screen.getByText('Demo Team #7')).toBeTruthy()
  expect(screen.queryByText('Rival Hyper #12')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Rival Hyper #12' }))
  expect(screen.getByText('Rival Hyper #12')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Rival Hyper #12' }))
  expect(screen.queryByText('Rival Hyper #12')).toBeNull()
})

test('no_field_shows_waiting', () => {
  setup(undefined, null)
  expect(screen.getByText(/En attente/)).toBeTruthy()
})
