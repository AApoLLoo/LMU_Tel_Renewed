import { render, screen, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Env, Field, ForecastNode, Snapshot } from '../../protocol'
import RaceControlView from '../ControlView'

function setup(over: Partial<Snapshot> = {}) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500), ...over }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: [], editStrategy: () => {} }
  render(<DashboardContext.Provider value={value}><RaceControlView /></DashboardContext.Provider>)
}

const node = (start_fraction: number, rain_chance: number): ForecastNode => ({ start_fraction, sky: 1, temp_c: 20, rain_chance, humidity: 60, wind_kmh: 14.4, wind_direction: 4 })
const withSession = (patch: Partial<Field['session']>): Field => {
  const f = demoSnapshot(4500).field!
  return { ...f, session: { ...f.session, ...patch } }
}

test('pit_estimate_in_seconds', () => {
  const env: Env = { ...demoSnapshot(4500).env!, pit_estimate: { penalties: 10.0, total: 42.5 } }
  setup({ env })
  const card = screen.getByTestId('pit-estimate')
  expect(within(card).getByText('42.5 s')).toBeTruthy()
  expect(card.textContent).not.toMatch(/min/)
})

test('forecast_of_current_session_kind', () => {
  const env: Env = {
    ...demoSnapshot(4500).env!,
    forecast: { practice: [node(0, 33), node(0.5, 34)], qualify: [], race: [node(0, 5), node(0.5, 81)] },
  }
  setup({ env })
  const forecast = screen.getByTestId('forecast')
  expect(within(forecast).getByText('81 %')).toBeTruthy()
  expect(within(forecast).queryByText('33 %')).toBeNull()
})

test('forecast_follows_practice_session', () => {
  const env: Env = {
    ...demoSnapshot(4500).env!,
    forecast: { practice: [node(0, 33), node(0.5, 34)], qualify: [], race: [node(0, 5), node(0.5, 81)] },
  }
  setup({ env, field: withSession({ kind: 'practice' }) })
  const forecast = screen.getByTestId('forecast')
  expect(within(forecast).getByText('33 %')).toBeTruthy()
  expect(within(forecast).queryByText('81 %')).toBeNull()
})

test('grip_wind_humidity_and_contacts_shown', () => {
  const env: Env = {
    ...demoSnapshot(4500).env!,
    forecast: { practice: [], qualify: [], race: [node(0, 5)] },
    contacts: [{ driver: 'GT #46', with: 'Immovable', at_s: 95 }, { driver: 'GT #46', with: 'Proto #22', at_s: 60 }],
  }
  setup({ env, field: withSession({ grip_level: 3, wind: { x: 3, y: 0, z: 4 } }) })
  expect(screen.getByText('niveau 3')).toBeTruthy()
  expect(screen.getByText('18 km/h')).toBeTruthy()
  expect(within(screen.getByTestId('forecast')).getByText(/humidité 60 % · vent 14 km\/h, sud/)).toBeTruthy()
  const contacts = within(screen.getByTestId('contacts')).getAllByRole('listitem')
  expect(contacts.map((c) => c.textContent)).toEqual([expect.stringMatching(/1 min 35.*GT #46.*un mur/), expect.stringMatching(/GT #46.*Proto #22/)])
})

test('blue_flag_for_us_is_an_alert', () => {
  const field = demoSnapshot(4500).field!
  setup({ field: { ...field, vehicles: field.vehicles.map((v) => ({ ...v, blue_flag: v.is_player })) } })
  expect(screen.getByText('Drapeau bleu pour notre voiture')).toBeTruthy()
})

test('caution_card_from_flag_state', () => {
  setup({ field: withSession({ yellow_flag_state: 2, game_phase: 6 }) })
  expect(screen.getByText('Neutralisation · stands fermés')).toBeTruthy()
  expect(screen.getByText('Se tenir prêt')).toBeTruthy()
  expect(screen.getByText('Neutralisation (FCY)')).toBeTruthy()
})

test('no_env_shows_waiting', () => {
  setup({ env: null, field: null, car: null })
  expect(screen.getAllByText(/en attente/).length).toBeGreaterThan(0)
  expect(document.body.textContent).not.toMatch(/NaN|undefined|Infinity/)
})
