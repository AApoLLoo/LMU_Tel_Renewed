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
