// Every setup driven, and new ones made from the game's files.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { vi } from 'vitest'
import { DashboardContext, type DashboardValue, type GameSource } from '../../dashboard/context'
import { createLiveStore } from '../../live/store'
import type { DrivenRun, GameSetup, SetupValue } from '../../protocol'
import SetupView from '../SetupView'

const WHEELS = ['FL', 'FR', 'RL', 'RR']
const KEYS = ['VM_REAR_WING', 'VM_BRAKE_BALANCE', 'VM_STEER_LOCK', ...['CAMBER', 'PRESSURE'].flatMap((k) => WHEELS.map((w) => `WM_${k}-W_${w}`))]
const setup = (over: Record<string, number> = {}): SetupValue[] => KEYS.map((key) => { const value = over[key] ?? 5; return { key, value, min: 0, max: 9, text: `${value} u` } })
const run = (over: Partial<DrivenRun> = {}): DrivenRun => ({
  session_id: 's', track: 'Circuit de Spa', kind: 'practice', at_ms: new Date('2026-12-05T21:00').getTime(), driver: 'max', laps_s: [138.5, 139], first_lap: 0, vehicle: 'NMFS #59', class: 'GT3',
  compound: null, fuel_l: null, wetness: 0, setup: setup(), left_s: null, name: '', note: '', test_id: null, ...over,
})
const file = (name: string, over: Record<string, number> = {}): GameSetup => ({ id: `Monza/${name}.svm`, track: 'Monza', name, car: 'Marque_X GT3', notches: setup(over).map(({ key, value, text }) => ({ key, value, text })) })

function show(runs: DrivenRun[], files: GameSetup[] | null, over: Partial<DashboardValue> = {}) {
  const make = vi.fn<GameSource['make']>((s) => Promise.resolve({ name: s.name }))
  const game: GameSource = { read: () => Promise.resolve(files && { tracks: ['Monza', 'Spa'], files }), make }
  const value: DashboardValue = { store: createLiveStore(), team: { id: 'seul', role: 'leader' }, members: [], editStrategy: () => {}, driven: () => Promise.resolve(runs), game, ...over }
  render(<DashboardContext.Provider value={value}><SetupView /></DashboardContext.Provider>)
  return make
}
const part = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const high = run({ setup: setup({ VM_REAR_WING: 7 }), laps_s: [137.9], name: 'Aileron haut' })

test('the_fastest_setup_of_a_circuit_comes_first', async () => {
  show([run(), high, run({ track: 'Monza', at_ms: 0 })], [file('Base')])
  part('Mes setups')
  const rows = (await screen.findAllByRole('row')).slice(1)
  expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['Aileron haut', 'Base'])
  expect(rows[0]!.textContent).toContain('2:17.900')
  expect(rows[1]!.textContent).toContain('dans le jeu')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Comparer Aileron haut' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Comparer Base' }))
  expect(screen.getByRole('row', { name: 'Aileron arrière 7 u 5 u' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Circuit'), { target: { value: 'Monza' } })
  expect(screen.getAllByRole('row').slice(1)).toHaveLength(1)
  expect(screen.queryByText('Ce qui change')).toBeNull()
})

test('a_setup_driven_becomes_a_file', async () => {
  const make = show([run(), high], [file('Base')])
  part('Mes setups')
  fireEvent.click(await screen.findByRole('button', { name: 'Faire un fichier de Aileron haut' }))
  expect((await screen.findByLabelText('Nom du nouveau setup') as HTMLInputElement).value).toBe('Aileron haut')
  // The circuit it was driven on, by the game's folder.
  expect((screen.getByLabelText('Circuit') as HTMLSelectElement).value).toBe('Spa')
  expect(screen.getByText(/^1 réglage changé/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer dans le jeu' }))
  await waitFor(() => expect(make).toHaveBeenCalledWith({ base: 'Monza/Base.svm', track: 'Spa', name: 'Aileron haut', notches: { VM_REAR_WING: 7 } }))
  expect(await screen.findByText(/« Aileron haut » est dans le jeu, au circuit Spa/)).toBeTruthy()
})

test('notches_change_within_the_limits_of_the_car', async () => {
  const make = show([run(), high], [file('Base', { VM_BRAKE_BALANCE: 9 }), file('Haut', { VM_REAR_WING: 6 })])
  part('Créer un setup')
  const up = (what: string) => fireEvent.click(screen.getByRole('button', { name: `Monter ${what}` }))
  const at = (what: string) => screen.getByRole('slider', { name: what }) as HTMLInputElement
  await screen.findByRole('slider', { name: 'Aileron arrière' })
  expect((screen.getByRole('button', { name: 'Monter Répartition de freinage' }) as HTMLButtonElement).disabled).toBe(true)
  up('Aileron arrière')
  expect(at('Aileron arrière').getAttribute('aria-valuetext')).toBe('6 u')
  // Never seen: only its number is known.
  fireEvent.change(at('Aileron arrière'), { target: { value: '8' } })
  expect(at('Aileron arrière').getAttribute('aria-valuetext')).toBe('cran 8')
  up('Carrossage, avant gauche')
  expect([at('Carrossage, avant droit').value, at('Carrossage, arrière gauche').value]).toEqual(['6', '5'])
  fireEvent.click(screen.getByRole('checkbox', { name: 'Changer la gauche et la droite ensemble' }))
  up('Pression, arrière droit')
  expect(at('Pression, arrière gauche').value).toBe('5')
  // Back where it was, it is no change.
  up('Angle de braquage')
  fireEvent.click(screen.getByRole('button', { name: 'Baisser Angle de braquage' }))
  expect(screen.getByText(/^4 réglages changés/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Nom du nouveau setup'), { target: { value: ' Essai ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer dans le jeu' }))
  await waitFor(() => expect(make).toHaveBeenCalledWith({ base: 'Monza/Base.svm', track: 'Monza', name: 'Essai', notches: { VM_REAR_WING: 8, 'WM_CAMBER-W_FL': 6, 'WM_CAMBER-W_FR': 6, 'WM_PRESSURE-W_RR': 6 } }))
  // Another file starts from its own notches.
  fireEvent.change(screen.getByLabelText('À partir de'), { target: { value: 'Monza/Haut.svm' } })
  expect(at('Aileron arrière').value).toBe('6')
  expect(screen.getByText(/^Aucun réglage changé/)).toBeTruthy()
})

test('says_why_nothing_can_be_made', async () => {
  show([], [file('Base')])
  part('Créer un setup')
  expect(await screen.findByText(/ne connaît pas encore les limites de cette voiture/)).toBeTruthy()
  expect(screen.queryByRole('slider')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Enregistrer dans le jeu' })).toBeNull()
})

test.each([[null, /introuvable sur ce PC/], [[], /Aucun setup enregistré dans le jeu/]])('without_the_game_or_its_files', async (files, text) => {
  show([run()], files)
  part('Créer un setup')
  expect(await screen.findByText(text)).toBeTruthy()
})

test('a_refusal_is_said', async () => {
  const make = show([run()], [file('Base')])
  make.mockImplementation(() => Promise.reject(new Error('Ce nom ne peut pas être celui d\'un fichier')))
  part('Créer un setup')
  fireEvent.change(await screen.findByLabelText('Nom du nouveau setup'), { target: { value: 'CON' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer dans le jeu' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Ce nom ne peut pas')
})

test('a_browser_has_the_library_and_no_file', async () => {
  show([run(), high], null, { game: undefined })
  expect(within(screen.getByRole('group', { name: 'Parties du setup' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Ma voiture', 'Mes setups'])
  part('Mes setups')
  expect(await screen.findByRole('row', { name: 'Setup du 05/12/2026' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Faire un fichier/ })).toBeNull()
})
