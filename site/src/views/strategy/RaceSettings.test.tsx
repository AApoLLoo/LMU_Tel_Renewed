import { fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_PLAN } from '../../strategy/plan'
import { RaceSettings } from './RaceSettings'

test('game_field_is_locked_and_tagged', () => {
  const plan = { ...DEFAULT_PLAN, race: { ...DEFAULT_PLAN.race, tank_l: 90 } }
  const edit = vi.fn()
  render(
    <RaceSettings plan={plan} values={{ ...plan.race, tank_l: 75 }} fromGame={new Set(['tank_l'] as const)} drivers={[]} edit={edit} onClose={() => {}} />,
  )
  const tank = screen.getByLabelText(/Réservoir \(L\)/) as HTMLInputElement
  expect(tank.value).toBe('75')
  expect(tank.disabled).toBe(true)
  expect(screen.getByText('jeu')).toBeTruthy()
  const pit = screen.getByLabelText("Durée d'arrêt (s)") as HTMLInputElement
  expect(pit.disabled).toBe(false)
  fireEvent.change(pit, { target: { value: '45' } })
  fireEvent.blur(pit)
  expect(edit).toHaveBeenCalledTimes(1)
})

test('locked_field_drops_typed_text_when_game_value_equals_manual', () => {
  const plan = { ...DEFAULT_PLAN, race: { ...DEFAULT_PLAN.race, tank_l: 90 } }
  const props = { plan, drivers: [], edit: vi.fn(), onClose: () => {} }
  const { rerender } = render(<RaceSettings {...props} values={plan.race} fromGame={new Set()} />)
  const typed = screen.getByLabelText(/Réservoir \(L\)/) as HTMLInputElement
  fireEvent.change(typed, { target: { value: '100' } })
  rerender(<RaceSettings {...props} values={plan.race} fromGame={new Set(['tank_l'] as const)} />)
  const tank = screen.getByLabelText(/Réservoir \(L\)/) as HTMLInputElement
  expect(tank.disabled).toBe(true)
  expect(tank.value).toBe('90')
})

test('locked_value_is_rounded', () => {
  const plan = DEFAULT_PLAN
  render(<RaceSettings plan={plan} values={{ ...plan.race, fuel_per_lap: 90 / 31 }} fromGame={new Set(['fuel_per_lap'] as const)} drivers={[]} edit={vi.fn()} onClose={() => {}} />)
  expect((screen.getByLabelText(/Carburant par tour/) as HTMLInputElement).value).toBe('2.9')
})
