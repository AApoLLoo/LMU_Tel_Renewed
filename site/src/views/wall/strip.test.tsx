import { fireEvent, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { DEMO_MEMBERS, demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Snapshot } from '../../protocol'
import { RaceStrip } from './RaceStrip'
import { useWall } from './useWall'

function setup(over: Partial<Snapshot> = {}, t = 4500) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(t), ...over }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: DEMO_MEMBERS.map((m) => m.username), editStrategy: vi.fn() }
  const wrapper = ({ children }: { children: ReactNode }) => <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>
  const wall = renderHook(() => useWall(), { wrapper }).result.current!
  const onSelect = vi.fn()
  render(<RaceStrip wall={wall} selected={null} onSelect={onSelect} />)
  return { onSelect, wall }
}

/** The colour as the DOM writes it back (jsdom turns hex into rgb()). */
const css = (c: string) => { const el = document.createElement('i'); el.style.backgroundColor = c; return el.style.backgroundColor }

test('one_block_per_stint_in_driver_colour', () => {
  const { wall } = setup()
  const blocks = screen.getAllByRole('button', { name: /^Relais \d+ ·/ })
  expect(blocks).toHaveLength(wall.data.stints.length)
  const first = wall.data.stints[0]!
  expect(blocks[0]!.getAttribute('aria-label')).toBe(`Relais ${first.id + 1} · ${first.driverId}`)
  expect(blocks[0]!.style.backgroundColor).toBe(css(first.driver.color))
  // Past stints sit where they were run, not squeezed to nothing.
  expect(first.isDone).toBe(true)
  expect(parseFloat(blocks[0]!.style.width)).toBeGreaterThan(1)
})

test('click_selects_stint', () => {
  const { onSelect, wall } = setup()
  const last = wall.data.stints[wall.data.stints.length - 1]!
  fireEvent.click(screen.getByRole('button', { name: `Relais ${last.id + 1} · ${last.driverId}` }))
  expect(onSelect).toHaveBeenCalledWith(last.id)
})

test('strip_uses_laps_without_end_time', () => {
  const snap = demoSnapshot(4500)
  setup({ field: { ...snap.field!, session: { ...snap.field!.session, end_s: null, max_laps: 300 } } })
  expect(screen.queryByText(/coucher/)).toBeNull()
  expect(screen.getAllByText(/^Tour \d+$/).length).toBeGreaterThan(0)
})

test('rain_window_drawn_from_forecast', () => {
  const snap = demoSnapshot(4500)
  const race = [{ start_fraction: 0, sky: 1, temp_c: 22, rain_chance: 5, humidity: null, wind_kmh: null, wind_direction: null }, { start_fraction: 0.5, sky: 4, temp_c: 18, rain_chance: 80, humidity: null, wind_kmh: null, wind_direction: null }]
  setup({ env: { ...snap.env!, forecast: { practice: [], qualify: [], race } } })
  expect(screen.getAllByTestId('rain').length).toBe(1)
})

test('strip_shows_rival_stops', () => {
  setup({}, 10800)
  const marks = screen.getAllByTestId('rival-stop')
  expect(marks.length).toBeGreaterThan(0)
  expect(marks.some((m) => /confiance haute/.test(m.getAttribute('aria-label')!))).toBe(true)
})
