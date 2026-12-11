import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { api } from '../../api/client'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { demoSnapshot, demoTrack } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Field } from '../../protocol'
import { mockFetch } from '../../test/fetch'
import MapView from '../MapView'
import { bounds, loadSessionTrack, project, trackFromSamples, traceAppend, type Point } from './track'

afterEach(() => vi.unstubAllGlobals())

const circle = (n: number, r: number): Point[] =>
  Array.from({ length: n }, (_, i) => ({ x: r * Math.cos((i / n) * 2 * Math.PI), z: r * Math.sin((i / n) * 2 * Math.PI) }))

test('track_from_samples_closed_and_simplified', () => {
  const samples = circle(2000, 500) // ~1.6 m apart
  const track = trackFromSamples(samples)
  expect(track.length).toBeLessThan(samples.length / 3)
  expect(track.length).toBeGreaterThan(50)
  expect(track[track.length - 1]).toEqual(track[0])
  expect(trackFromSamples([])).toEqual([])
})

test('trace_skips_points_closer_than_step', () => {
  const t0 = traceAppend([], { x: 0, z: 0 })
  expect(t0).toEqual([{ x: 0, z: 0 }])
  const t1 = traceAppend(t0, { x: 3, z: 0 })
  expect(t1).toBe(t0)
  const t2 = traceAppend(t0, { x: 6, z: 0 })
  expect(t2).toEqual([{ x: 0, z: 0 }, { x: 6, z: 0 }])
  expect(traceAppend(t2, { x: 8, z: 0 }, 1)).toHaveLength(3)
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
      ? [200, [{ lap: 3, has_samples: true }, { lap: 4, has_samples: true }, { lap: 5, has_samples: false }]]
      : path === '/api/sessions/s1/laps/4' ? [200, { lap: 4, samples }] : [404, { error: 'introuvable' }],
  )
  const track = await loadSessionTrack(api({ base: 'http://server.test', token: 'jwt' }), 's1')
  expect(calls.map((c) => new URL(c.url).pathname)).toEqual(['/api/sessions/s1/laps', '/api/sessions/s1/laps/4'])
  expect(track!.length).toBeGreaterThan(10)
  mockFetch(() => [200, [{ lap: 2, has_samples: false }]])
  expect(await loadSessionTrack(api({ base: 'http://server.test', token: 'jwt' }), 's1')).toBeNull()
})

function setup(loadTrack?: DashboardValue['loadTrack'], field: Field | null = demoSnapshot(4500).field) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500), field }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', carCategory: 'Hypercar', role: 'leader' }, members: [], editStrategy: () => {}, loadTrack }
  render(<DashboardContext.Provider value={value}><MapView /></DashboardContext.Provider>)
  return store
}

test('outline_drawn_from_loaded_track', async () => {
  setup(() => Promise.resolve(demoTrack()))
  await waitFor(() => expect(screen.getByTestId('track').getAttribute('d')).toMatch(/Z$/))
})

test('falls_back_to_live_trace_without_laps', async () => {
  const store = setup(() => Promise.resolve(null))
  await waitFor(() => expect(screen.getByText(/tracé en cours/)).toBeTruthy())
  for (let t = 4501; t < 4520; t++) act(() => store.apply({ t: 'field', ...demoSnapshot(t).field! }, t))
  const d = screen.getByTestId('track').getAttribute('d')!
  expect(d.split('L').length).toBeGreaterThan(5)
  expect(d).not.toMatch(/Z$/)
})

test('labels_only_player_and_selected', () => {
  setup(() => Promise.resolve(demoTrack()))
  expect(screen.getByText('Demo Team #7')).toBeTruthy()
  expect(screen.queryByText('Rival Hyper #12')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Rival Hyper #12' }))
  expect(screen.getByText('Rival Hyper #12')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Rival Hyper #12' }))
  expect(screen.queryByText('Rival Hyper #12')).toBeNull()
})

test('no_field_shows_waiting', () => {
  setup(undefined, null)
  expect(screen.getByText(/en attente/)).toBeTruthy()
})
