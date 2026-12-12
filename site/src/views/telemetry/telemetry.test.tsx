import { act, render, screen, within } from '@testing-library/react'
import { Profiler } from 'react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Snapshot } from '../../protocol'
import TelemetryView from '../analysis/CarTelemetry'

function setup(over: Partial<Snapshot> = {}) {
  const store = createLiveStore()
  const snap = { ...demoSnapshot(4500), ...over }
  store.apply({ t: 'snapshot', ...snap }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: [], editStrategy: () => {} }
  let renders = 0
  render(
    <DashboardContext.Provider value={value}>
      <Profiler id="t" onRender={() => renders++}><TelemetryView /></Profiler>
    </DashboardContext.Provider>,
  )
  return { store, snap, renders: () => renders }
}

test('renders_car_values_with_units', () => {
  const { snap } = setup()
  const car = snap.car!
  expect(screen.getByText(`${Math.round(car.speed_kmh!)} km/h`)).toBeTruthy()
  expect(screen.getByTestId('gear').textContent).toBe(String(car.gear))
  const fl = screen.getByTestId('tyre-0')
  expect(within(fl).getByText('172 kPa')).toBeTruthy()
  expect(within(fl).getByText('90 °C')).toBeTruthy()
  expect(within(fl).getByText(`${Math.round(car.tyres.wear[0]! * 100)} %`)).toBeTruthy()
  expect(within(fl).getByText('MEDIUM')).toBeTruthy()
  expect(screen.getByText(`${car.fuel_l!.toFixed(1)} L`)).toBeTruthy()
  expect(screen.getByText('102 °C')).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/NaN|undefined/)
})

test('no_car_shows_waiting', () => {
  setup({ car: null })
  expect(screen.getByText(/en attente des données de la voiture/)).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/NaN|undefined/)
})

test('brake_wear_in_percent', () => {
  setup()
  const fl = screen.getByTestId('tyre-0')
  expect(within(fl).getByText('92 %')).toBeTruthy()
  expect(within(screen.getByTestId('tyre-3')).getByText('95 %')).toBeTruthy()
})

test('telemetry_rerenders_on_car_only', () => {
  const { store, renders } = setup()
  const before = renders()
  act(() => store.apply({ t: 'field', ...demoSnapshot(4510).field! }, 1))
  act(() => store.apply({ t: 'env', ...demoSnapshot(4510).env! }, 1))
  expect(renders()).toBe(before)
  act(() => store.apply({ t: 'car', ...demoSnapshot(4510).car! }, 1))
  expect(renders()).toBe(before + 1)
})

test('telemetry_shows_regen_and_soc', () => {
  const car = { ...demoSnapshot(4500).car! }
  car.hybrid = { ...car.hybrid, regen_kw: 120, soc: 0.55, lift_and_coast: 40 }
  setup({ car })
  expect(screen.getByText('120 kW')).toBeTruthy()
  expect(screen.getByText('55 %')).toBeTruthy()
  expect(screen.getByText('40 %')).toBeTruthy()
})

test('tyre_temperature_green_near_optimal', () => {
  const car = { ...demoSnapshot(4500).car! }
  car.tyres = { ...car.tyres, surface_c: [70, 89, 86, 85], optimal_c: [75, 75, 75, 75] }
  setup({ car })
  expect(within(screen.getByTestId('tyre-0')).getByText('70 °C').className).toContain('text-emerald-300')
  expect(within(screen.getByTestId('tyre-1')).getByText('89 °C').className).toContain('text-red-400')
})
