import { act, fireEvent, render, screen } from '@testing-library/react'
import { DashboardContext, type DashboardValue, type SealSource } from '../../dashboard/context'
import { DEMO_MEMBERS, demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Seal, SealedPlan, SessionKind } from '../../protocol'
import { seal } from '../../test/paddock'
import StintsView from '../StintsView'
import { WallProvider } from '../wall/WallContext'

const snapshot = demoSnapshot(4500)
const here = snapshot.session!.session_id

async function open(kept: Seal | null = null, { kind = 'race' as SessionKind, lapTime = snapshot.averages.lap_time } = {}) {
  let now = kept
  const seals = {
    load: vi.fn(async () => now),
    seal: vi.fn(async (session: string, lap: number, plan: SealedPlan) => { now = seal({ session_id: session, lap, plan }) }),
    open: vi.fn(async () => { now = { ...now!, opened: true } }),
  } satisfies SealSource
  const store = createLiveStore()
  const field = { ...snapshot.field!, session: { ...snapshot.field!.session, kind } }
  store.apply({ t: 'snapshot', ...snapshot, field, averages: { ...snapshot.averages, lap_time: lapTime } }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: DEMO_MEMBERS.map((m) => m.username), editStrategy: vi.fn(), seals }
  render(<DashboardContext.Provider value={value}><WallProvider><StintsView /></WallProvider></DashboardContext.Provider>)
  await act(async () => {})
  return { seals, store }
}
const card = () => screen.queryByText('Sous scellés')?.closest('section') ?? null
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }

test('the_plan_is_sealed_in_two_clicks', async () => {
  const { seals } = await open()
  const [, stops, laps] = /(\d+) arrêts?, (\d+) tours/.exec(card()!.textContent!)!
  await press('Mettre sous scellés')
  expect(seals.seal).not.toHaveBeenCalled()
  await press('Oui, sceller ce plan')
  const [session, lap, plan] = seals.seal.mock.calls[0]!
  expect([session, plan.stops.length, plan.laps]).toEqual([here, Number(stops), Number(laps)])
  expect(lap).toBe(snapshot.field!.vehicles.find((v) => v.is_player)!.laps)
  expect(card()!.textContent).toContain(`Sous scellés depuis le tour ${lap}`)
  expect(screen.queryByRole('button', { name: 'Mettre sous scellés' })).toBeNull()
  // Mine to read all along.
  expect(card()!.textContent).toContain(`${laps} tours`)
})

test('opened_by_hand_in_two_clicks', async () => {
  const { seals } = await open(seal({ session_id: here, plan: { stops: [40, 80], laps: 120 } }))
  await press('Ouvrir maintenant')
  expect(seals.open).not.toHaveBeenCalled()
  await press('Oui, montrer mon plan')
  expect(seals.open).toHaveBeenCalledWith(here)
  expect(card()!.textContent).toContain('2 arrêts prévus, aucun fait jusqu’ici.')
  expect(screen.queryByRole('button', { name: /Ouvrir/ })).toBeNull()
})

test('outside_a_race_there_is_nothing_to_seal', async () => {
  await open(null, { kind: 'practice' })
  expect(card()).toBeNull()
})

test('the_seal_of_another_race_is_not_this_one', async () => {
  await open(seal({ session_id: 'hier', opened: true, over: true, plan: { stops: [40], laps: 80 } }))
  expect(screen.getByRole('button', { name: 'Mettre sous scellés' })).toBeTruthy()
})

test('an_unfinished_plan_says_why_it_waits', async () => {
  await open(null, { lapTime: null })
  expect((screen.getByRole('button', { name: 'Mettre sous scellés' }) as HTMLButtonElement).disabled).toBe(true)
  expect(card()!.textContent).toContain('après ton premier tour chronométré')
})

test('a_refusal_is_said', async () => {
  const { seals } = await open()
  seals.seal.mockRejectedValueOnce(new Error('Un plan se met sous scellés pendant une course'))
  await press('Mettre sous scellés')
  await press('Oui, sceller ce plan')
  expect(screen.getByRole('alert').textContent).toBe('Un plan se met sous scellés pendant une course')
})
