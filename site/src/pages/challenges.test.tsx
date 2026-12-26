import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { contests, toPost } from '../engine/challenges'
import type { BestLap, Ghost, GhostList, LapUpload } from '../protocol'
import { demoSnapshot, demoTraces } from '../live/demo'
import { createLiveStore } from '../live/store'
import { renderApp, server, where, type Routes } from '../test/app'
import { info, state } from '../test/paddock'

const NOW = new Date(2026, 11, 26, 12).getTime()
const ghost = (id: string, pc: string, time: number, g: Partial<Ghost> = {}): Ghost => ({
  id, of: 'a', pc, name: { moi: 'Antoine', max: 'Max', lea: 'Léa', tom: 'Tom' }[pc]!, track: 'Le Mans', class: 'LMGT3', vehicle: 'Porsche', lap_time_s: time, at_ms: NOW, gone: false, ...g,
})
const challenge = ghost('a', 'max', 230.5, { of: null })
const list = (ghosts: Ghost[], coming: string[] = []): GhostList => ({ me: 'moi', ghosts, coming, problem: null })
const best = (time: number, b: Partial<BestLap> = {}): BestLap => ({ session_id: 'hier', lap: 4, lap_time_s: time, track: 'Le Mans', class: 'LMGT3', vehicle: 'BMW', at_ms: NOW, ...b })
const order = (l: GhostList) => contests(l).map((c) => c.laps.map((g) => g.id).join(''))

// Two real-looking laps of the demo's circuit.
const store = createLiveStore()
store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
let samples: LapUpload[]
beforeAll(async () => {
  const traces = demoTraces(store)
  const session = (await traces.sessions())[0]!.id
  const laps = (await traces.laps(session)).filter((l) => l.has_samples && l.lap_time).slice(-2)
  samples = await Promise.all(laps.map((l) => traces.lap(session, l.lap)))
})

function open(path: string, ghosts: GhostList, bests: BestLap[] = [], more: Routes = {}) {
  const calls = server({
    'GET /pc/paddock': [200, state(info())],
    'GET /pc/paddock/ghosts': [200, ghosts],
    'GET /api/teams/seul/bests': [200, bests],
    ...Object.fromEntries(ghosts.ghosts.map((g, i) => [`GET /pc/paddock/ghosts/${g.id}`, [200, samples[i % 2]] as [number, unknown]])),
    ...more,
  })
  renderApp(path)
  return calls
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nmfs.token', 'jwt')
  localStorage.setItem('nmfs.solo', '1')
})
afterEach(() => vi.unstubAllGlobals())

test('one_lap_for_each_driver_fastest_first', () => {
  const other = ghost('z', 'lea', 100, { of: null, track: 'Monza', at_ms: NOW + 1 })
  expect(order(list([challenge, ghost('b', 'lea', 229), ghost('c', 'tom', 231), other]))).toEqual(['z', 'bac'])
  // Max improved his own.
  expect(order(list([challenge, ghost('b', 'lea', 229), ghost('c', 'max', 228)]))).toEqual(['cb'])
})

test('a_lap_on_its_way_is_not_ranked', () => {
  const [c] = contests(list([challenge, ghost('b', 'lea', 229), ghost('c', 'tom', 231)], ['b']))
  expect([c!.laps.map((g) => g.id), c!.coming.map((g) => g.id)]).toEqual([['a', 'c'], ['b']])
  // Known by its author alone for now: the challenge is told all the same.
  expect(contests(list([challenge], ['a']))[0]!.coming).toHaveLength(1)
})

test('my_lap_is_offered_when_it_helps', () => {
  const offer = (bests: BestLap[], ghosts = [challenge], coming: string[] = []) => toPost(contests(list(ghosts, coming))[0]!, 'moi', bests)?.lap_time_s ?? null
  expect(offer([best(240)])).toBe(240)
  expect(offer([best(210, { track: 'Monza' }), best(210, { class: 'Hyper' })])).toBeNull()
  expect(offer([best(235)], [challenge, ghost('b', 'moi', 236)])).toBe(235)
  expect(offer([best(236)], [challenge, ghost('b', 'moi', 236)])).toBeNull()
  expect(offer([best(236)], [challenge, ghost('b', 'moi', 236)], ['b'])).toBeNull()
  // My own challenge counts as sent.
  expect(offer([best(231)], [ghost('a', 'moi', 230.5, { of: null })])).toBeNull()
})

test('a_challenge_is_opened_from_my_best_laps', async () => {
  const mine = best(229.1234)
  const calls = open('/paddock/defis', list([]), [mine, best(120, { track: 'Monza', class: 'Hyper', vehicle: 'Ferrari' })], {
    'GET /api/sessions/hier/laps/4': [200, { ...samples[0], session_id: 'hier' }],
    'PUT /pc/paddock/ghosts': [200, list([ghost('n', 'moi', 229.1234, { of: null })])],
  })
  expect(await screen.findByText(/Aucun défi/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Lancer un défi' }))
  const dialog = await screen.findByRole('dialog', { name: 'Lancer un défi' })
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Le Mans, GT3, BMW, 3:49.123' }))
  const link = await screen.findByRole('link', { name: 'Le Mans GT3' })
  expect(link.getAttribute('href')).toBe('/paddock/defis/n')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ of: null, track: 'Le Mans', class: 'LMGT3', vehicle: 'BMW', lap: { session_id: 'hier' } })
})

test('an_answer_older_than_what_i_did_changes_nothing', async () => {
  server({
    'GET /pc/paddock': [200, state(info())],
    'GET /pc/paddock/ghosts': [200, list([])],
    'GET /api/teams/seul/bests': [200, [best(229.1)]],
    'GET /api/sessions/hier/laps/4': [200, samples[0]],
    'PUT /pc/paddock/ghosts': [200, list([ghost('n', 'moi', 229.1, { of: null })])],
  })
  const answer = fetch
  let arrive = () => {}
  const late = new Promise<void>((r) => { arrive = r })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const r = await answer(url, init)
    if (url.endsWith('/ghosts') && init?.method !== 'PUT') await late
    return r
  })
  renderApp('/paddock/defis')
  fireEvent.click(await screen.findByRole('button', { name: 'Lancer un défi' }))
  fireEvent.click(await screen.findByRole('button', { name: /3:49.100/ }))
  await screen.findByRole('link', { name: 'Le Mans GT3' })
  await act(async () => arrive())
  expect(screen.getByRole('link', { name: 'Le Mans GT3' })).toBeTruthy()
})

test('without_a_recorded_lap_the_app_says_how', async () => {
  open('/paddock/defis', list([]))
  fireEvent.click(await screen.findByRole('button', { name: 'Lancer un défi' }))
  expect((await screen.findByRole('dialog')).textContent).toContain('« Enregistrer mes tours »')
})

test('a_challenge_is_answered_in_one_click', async () => {
  const calls = open('/paddock/defis', list([challenge]), [best(229.9)], {
    'GET /api/sessions/hier/laps/4': [200, samples[0]],
    'PUT /pc/paddock/ghosts': [422, { error: 'Ce défi a été retiré' }],
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer mon 3:49.900' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Ce défi a été retiré')
  expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ of: 'a' })
})

test('the_ranking_and_two_laps_side_by_side', async () => {
  open('/paddock/defis/a', list([challenge, ghost('b', 'lea', 229), ghost('c', 'moi', 231)]))
  const rows = within(await screen.findByRole('list', { name: 'Classement' })).getAllByRole('listitem')
  expect(rows.map((r) => r.textContent)).toEqual([expect.stringMatching(/Léa.*3:49\.000/), expect.stringMatching(/Max.*3:50\.500.*\+1\.500/), expect.stringMatching(/Antoine.*3:51\.000.*\+2\.000/)])
  // Mine against the best one.
  const choice = (label: string) => screen.getByLabelText(label) as HTMLSelectElement
  expect([choice('Tour').value, choice('Référence').value]).toEqual(['c', 'b'])
  expect(await screen.findByLabelText('Écart cumulé')).toBeTruthy()
  fireEvent.change(choice('Tour'), { target: { value: 'a' } })
  expect(choice('Tour').value).toBe('a')
  cleanup()
  // The best one is mine: against the next.
  open('/paddock/defis/a', list([challenge, ghost('c', 'moi', 229)]))
  await screen.findByRole('list', { name: 'Classement' })
  expect([choice('Tour').value, choice('Référence').value]).toEqual(['c', 'a'])
})

test('a_lap_on_its_way_is_said', async () => {
  open('/paddock/defis/a', list([challenge, ghost('b', 'lea', 229)], ['b']))
  expect(await screen.findByText('Le tour de Léa arrive.')).toBeTruthy()
  expect(within(screen.getByRole('list', { name: 'Classement' })).getAllByRole('listitem')).toHaveLength(1)
})

test('only_mine_can_be_withdrawn', async () => {
  let now = list([challenge, ghost('c', 'moi', 231)])
  const calls = open('/paddock/defis/a', now, [], {
    'GET /pc/paddock/ghosts': () => [200, now],
    'DELETE /pc/paddock/ghosts/c': () => [200, (now = list([challenge]))],
  })
  expect(await screen.findAllByRole('button', { name: /^Retirer/ })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Retirer mon tour' }))
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Oui, le retirer' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Retirer/ })).toBeNull())
  expect(where()).toBe('/paddock/defis/a')
  cleanup()
  // Withdrawn by its author while I look.
  open('/paddock/defis/a', list([]))
  await waitFor(() => expect(where()).toBe('/paddock/defis'))
  expect(await screen.findByText('Ce défi a été retiré')).toBeTruthy()
})
