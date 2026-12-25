import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DashboardContext, type DashboardValue, type SavedStrategy } from '../../dashboard/context'
import { DEMO_MEMBERS, demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import { parsePlan, type RacePlan } from '../../strategy/plan'
import StintsView from '../StintsView'
import { WallProvider } from '../wall/WallContext'

const kept = (name: string, plan: unknown = {}, track: string | null = 'Le Mans'): SavedStrategy => ({ name, track, saved_at_ms: Date.UTC(2026, 11, 12, 12), plan })

/** A shelf like the app's: every answer is the whole list. */
function shelf(...all: SavedStrategy[]) {
  return {
    list: vi.fn(async () => all),
    save: vi.fn(async (s: Pick<SavedStrategy, 'name' | 'track' | 'plan'>) => (all = [{ ...s, saved_at_ms: 0 }, ...all.filter((x) => x.name !== s.name)])),
    remove: vi.fn(async (name: string) => (all = all.filter((x) => x.name !== name))),
  }
}

function setup(t: number | null, saved?: ReturnType<typeof shelf>, plan: unknown = {}) {
  const store = createLiveStore()
  if (t !== null) {
    const snap = demoSnapshot(t)
    // Not the length written in the plan.
    snap.field!.session.end_s = 5 * 3600
    store.apply({ t: 'snapshot', ...snap }, 0)
  } else store.apply({ t: 'strategy', version: 1, plan, edited_by: null }, 0)
  const editStrategy = vi.fn((base: number, p: RacePlan) => store.apply({ t: 'strategy', version: base + 1, plan: p, edited_by: 'demo-martin' }, 0))
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: DEMO_MEMBERS.map((m) => m.username), editStrategy, saved }
  render(<DashboardContext.Provider value={value}><WallProvider><StintsView /></WallProvider></DashboardContext.Provider>)
  return { store, plan: () => parsePlan(store.getState().strategy.plan) }
}

const press = (name: string, within_ = screen as Pick<typeof screen, 'getByRole'>) => act(async () => { fireEvent.click(within_.getByRole('button', { name })) })
const open = async () => { await press('Mes stratégies'); return within(screen.getByRole('dialog', { name: 'Mes stratégies' })) }
const name = (v: string) => fireEvent.change(screen.getByLabelText('Nom'), { target: { value: v } })

test('no_list_where_the_page_has_none', () => {
  setup(null)
  expect(screen.queryByRole('button', { name: 'Mes stratégies' })).toBeNull()
})

test('saves_what_is_on_screen', async () => {
  const s = shelf()
  const { store } = setup(4500, s)
  await open()
  expect(screen.getByText(/Aucune stratégie enregistrée/)).toBeTruthy()
  name('  Demo 6 h ')
  await press('Enregistrer')
  const sent = s.save.mock.calls[0]![0]
  expect([sent.name, sent.track]).toEqual(['Demo 6 h', store.getState().field!.session.track])
  const plan = parsePlan(sent.plan)
  expect(plan.stints).toEqual(parsePlan(store.getState().strategy.plan).stints)
  // The settings the game gave are part of what was on screen.
  expect(plan.race.duration_h).toBe(5)
  expect(screen.getByRole('listitem', { name: 'Demo 6 h' })).toBeTruthy()
})

test('a_taken_name_is_replaced_only_when_asked', async () => {
  const s = shelf(kept('Le Mans'))
  setup(null, s)
  await open()
  name('Le Mans')
  await press('Enregistrer')
  expect(s.save).not.toHaveBeenCalled()
  expect(screen.getByText('« Le Mans » existe déjà.')).toBeTruthy()
  // Another name is no longer that question.
  name('Le Mans 2')
  expect(screen.queryByText('« Le Mans » existe déjà.')).toBeNull()
  name('Le Mans')
  await press('Enregistrer')
  await press('Remplacer')
  expect(s.save).toHaveBeenCalledOnce()
})

test('loads_then_goes_back', async () => {
  const before = { stints: { 1: { laps: 9 } } }
  const { plan } = setup(null, shelf(kept('Monza', { race: { duration_h: 6 }, stints: { 0: { laps: 21, driver: 'pilote' } } }, null)), before)
  const dialog = await open()
  const item = within(dialog.getByRole('listitem', { name: 'Monza' }))
  expect(item.getByText('12/12/2026')).toBeTruthy()
  await press('Charger Monza', item)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect([plan().race.duration_h, plan().stints]).toEqual([6, { 0: { laps: 21 } }])
  act(() => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }) })
  expect([plan().race.duration_h, plan().stints]).toEqual([24, before.stints])
})

test('loading_during_a_race_keeps_what_was_run', async () => {
  const { plan } = setup(4500, shelf(kept('Pluie', { race: { tank_l: 12 }, stints: { 0: { laps: 1 }, 30: { laps: 7 } } })))
  const before = plan()
  const dialog = await open()
  expect(dialog.getByText(/relais déjà faits ne changent pas/)).toBeTruthy()
  await press('Charger Pluie', dialog)
  expect(plan().stints['0']).toEqual(before.stints['0'])
  expect(plan().stints['30']).toEqual({ laps: 7 })
  expect(plan().race).toEqual(before.race)
})

test('removing_asks_first', async () => {
  const s = shelf(kept('Monza'), kept('Spa'))
  setup(null, s)
  const dialog = await open()
  await press('Supprimer Monza', dialog)
  expect(s.remove).not.toHaveBeenCalled()
  await press('Garder', dialog)
  await press('Supprimer Monza', dialog)
  await press('Supprimer', dialog)
  expect(s.remove).toHaveBeenCalledExactlyOnceWith('Monza')
  expect(dialog.getAllByRole('listitem').map((l) => l.getAttribute('aria-label'))).toEqual(['Spa'])
})

test('a_refusal_is_shown', async () => {
  const s = shelf()
  s.list.mockRejectedValue(new Error('Tes stratégies sont illisibles'))
  setup(null, s)
  await open()
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('illisibles'))
  // Not said to be empty: they are only unreadable.
  expect(screen.queryByText(/Aucune stratégie enregistrée/)).toBeNull()
})
