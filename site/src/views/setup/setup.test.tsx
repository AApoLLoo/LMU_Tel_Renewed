import { render, screen, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Env, Snapshot } from '../../protocol'
import SetupView from '../SetupView'

function setup(env: Partial<Env> | null, over: Partial<Snapshot> = {}) {
  const store = createLiveStore()
  const demo = demoSnapshot(4500)
  store.apply({ t: 'snapshot', ...demo, ...over, env: env && { ...demo.env!, ...env } }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: [], editStrategy: () => {} }
  render(<DashboardContext.Provider value={value}><SetupView /></DashboardContext.Provider>)
}
const s = (key: string, value: number, max: number, text: string) => ({ key, value, min: 0, max, text })

test('settings_show_value_minimum_and_maximum', () => {
  setup({ setup: [s('VM_REAR_WING', 1, 6, '6.0 deg'), s('VM_SOMETHING_NEW', 2, 9, 'P2')] })
  const wing = screen.getByText('Aileron arrière').closest('li')!
  expect(within(wing).getByText('6.0 deg')).toBeTruthy()
  expect(within(wing).getByText('cran 1, de 0 à 6')).toBeTruthy()
  // A setting this page does not know still shows, under the game's name.
  expect(screen.getByText('Something new')).toBeTruthy()
})

test('wheel_settings_side_by_side', () => {
  const wheels = ['FL', 'FR', 'RL', 'RR'].map((w, i) => s(`WM_CAMBER-W_${w}`, 20 + i, 32, `-${i}.0 deg`))
  setup({ setup: wheels })
  const cells = within(screen.getByRole('row', { name: /Carrossage/ })).getAllByRole('cell')
  expect(cells.map((c) => c.textContent)).toEqual(['-0.0 degcran 20, de 0 à 32', '-1.0 degcran 21, de 0 à 32', '-2.0 degcran 22, de 0 à 32', '-3.0 degcran 23, de 0 à 32'])
})

test('tyres_stock_ideal_temperature_and_expected_usage', () => {
  setup({ tyres_available: 56, tyres_new: 52, compounds: [{ name: 'Medium', optimal_c: 92 }, { name: 'Wet', optimal_c: 50 }], expected_fuel_per_lap: 3.24, expected_ve_per_lap: 3.84 })
  const card = within(screen.getByTestId('tyres'))
  for (const text of ['52 sur 56', '92 °C', '50 °C', '3.24 L', '3.8 %']) expect(card.getByText(text)).toBeTruthy()
})

test('waiting_without_the_game', () => {
  setup(null)
  expect(screen.getByText(/entre au garage/)).toBeTruthy()
})
