import { fireEvent, render, screen, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { fromUtcMinute } from '../../engine/availability'
import { DEMO_MEMBERS, demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { ForecastNode } from '../../protocol'
import { parsePlan, type RacePlan } from '../../strategy/plan'
import StintsView from '../StintsView'
import { WallProvider } from '../wall/WallContext'

const [martin, dubois] = DEMO_MEMBERS.map((m) => m.username)
const rainy = [0, 0, 70, 0, 0].map((rain_chance, k): ForecastNode => ({ start_fraction: k / 4, sky: null, temp_c: null, rain_chance, humidity: null, wind_kmh: null, wind_direction: null }))

function setup(t: number | null, forecast: ForecastNode[] | null = null) {
  const store = createLiveStore()
  if (t !== null) {
    const snap = structuredClone(demoSnapshot(t))
    snap.env!.forecast = forecast && { race: forecast, practice: [], qualify: [] }
    store.apply({ t: 'snapshot', ...snap }, 0)
  }
  const editStrategy = (base: number, plan: RacePlan) => store.apply({ t: 'strategy', version: base + 1, plan, edited_by: martin! }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: DEMO_MEMBERS.map((m) => m.username), me: dubois, editStrategy }
  render(<DashboardContext.Provider value={value}><WallProvider><StintsView /></WallProvider></DashboardContext.Provider>)
  return () => parsePlan(store.getState().strategy.plan)
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

test('an_absence_moves_the_stints_and_a_chosen_driver_is_only_warned_about', () => {
  const plan = setup(4500)
  const drivers = () => screen.getAllByLabelText<HTMLSelectElement>(/^Pilote du relais/).map((s) => s.value)
  expect(drivers().slice(4)).toContain(dubois)
  press('Disponibilités')
  expect((screen.getByLabelText('Pilote') as HTMLSelectElement).value, 'me first').toBe(dubois)
  expect(screen.queryByLabelText('Départ de la course'), 'it has started').toBeNull()
  expect(screen.getByRole('button', { name: 'Ajouter' })).toHaveProperty('disabled', true)
  type('Absent de', '00:00')
  type('à', '00:00')
  press('Ajouter')
  expect(plan().away[dubois!]!.map(([from]) => fromUtcMinute(from))).toEqual(['00:00'])
  expect(drivers().slice(4)).not.toContain(dubois)
  expect(screen.queryByText('indisponible')).toBeNull()

  fireEvent.change(screen.getByLabelText('Pilote du relais 6'), { target: { value: dubois } })
  expect(within(screen.getByRole('row', { name: 'Relais 6' })).getByText('indisponible')).toBeTruthy()
  expect(screen.getByText(`Relais 6 : ${dubois} n’est pas disponible`)).toBeTruthy()

  press(/^Retirer l’absence/)
  expect(plan().away).toEqual({})
  expect(screen.queryByText('indisponible')).toBeNull()
})

test('before_the_race_absences_wait_for_the_start', () => {
  const plan = setup(null)
  press('Disponibilités')
  type('Absent de', '03:00')
  type('à', '06:00')
  press('Ajouter')
  expect(screen.getByText(/Sans l’heure du départ/)).toBeTruthy()
  type('Départ de la course', '2027-01-09T14:00')
  expect(plan().start_at_ms).toBe(new Date(2027, 0, 9, 14).getTime())
  expect((screen.getByLabelText('Départ de la course') as HTMLInputElement).value).toBe('2027-01-09T14:00')
  expect(screen.queryByText(/Sans l’heure du départ/)).toBeNull()
  type('Départ de la course', '')
  expect(plan().start_at_ms).toBeNull()
})

test('the_forecast_makes_a_second_plan', () => {
  const plan = setup(4500, rainy)
  const card = within(screen.getByTestId('weather-plan'))
  expect(card.getByText('70 %')).toBeTruthy()
  expect(card.getByText(/Passe en pneus pluie/)).toBeTruthy()
  expect(card.getByText(/Reviens aux slicks/)).toBeTruthy()
  press('Préparer le plan pluie')
  const [sc] = plan().scenarios
  expect(sc!.name).toBe('Plan pluie')
  expect(Object.values(sc!.stints).some((s) => s.wet)).toBe(true)
  expect(plan().stints, 'the followed plan stays dry').toEqual({})
  expect(screen.getAllByTestId('lane')[1]!.textContent).toContain('s’il pleut')
  press('Refaire le plan pluie')
  expect(plan().scenarios).toHaveLength(1)
})

test('without_rain_the_followed_plan_is_enough', () => {
  setup(4500, rainy.map((n) => ({ ...n, rain_chance: 20 })))
  expect(screen.getByText(/Pas de pluie en vue, 20 % de risque au plus/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /plan pluie/ })).toBeNull()
})
