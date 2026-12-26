import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { Agenda, Meeting } from '../protocol'
import { renderApp, server, type, where, type Routes } from '../test/app'
import { info, state } from '../test/paddock'

const HOUR = 3_600_000
const race = (m: Partial<Meeting> = {}): Meeting => ({
  id: 'a1', pc: 'moi', name: 'Antoine', track: 'Spa', start_ms: Date.now() + 80 * HOUR, hours: 6, note: '', coming: [{ pc: 'moi', name: 'Antoine', coming: true, rev: 1 }], gone: false, ...m,
})
const agenda = (meetings: Meeting[], problem: string | null = null): Agenda => ({ me: 'moi', meetings, problem })
const theirs = (m: Partial<Meeting> = {}) => race({ id: 'b2', pc: 'pc-lea', name: 'Léa', track: 'Le Mans', coming: [{ pc: 'pc-lea', name: 'Léa', coming: true, rev: 1 }, { pc: 'pc-max', name: 'Max', coming: false, rev: 2 }], ...m })

function open(now: Agenda, more: Routes = {}, path = '/paddock/calendrier') {
  const calls = server({ 'GET /api/my-lineups': [200, [{ id: 'seul', myRole: 'leader' }]], 'GET /pc/paddock': [200, state(info())], 'GET /pc/paddock/agenda': [200, now], ...more })
  renderApp(path)
  return calls
}
const card = async (track: string) => (await screen.findByRole('heading', { name: track })).closest('article')!
const sent = (calls: ReturnType<typeof open>, method: string) => calls.filter((c) => c.method === method).map((c) => [new URL(c.url).pathname, c.body])

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nmfs.token', 'jwt')
  localStorage.setItem('nmfs.solo', '1')
})
afterEach(() => vi.unstubAllGlobals())

test('the_races_planned_say_who_comes', async () => {
  open(agenda([race(), theirs({ start_ms: Date.now() - HOUR, note: 'GT3 seulement' })]))
  const mine = await card('Spa')
  for (const part of ['dans 3 jours', '6 h 00 de course', 'Proposée par toi', 'Présents : toi']) expect(mine.textContent).toContain(part)
  expect(mine.textContent).not.toContain('Absents')
  const other = await card('Le Mans')
  for (const part of ['En cours', 'Proposée par Léa', 'Présents : Léa', 'Absents : Max', 'GT3 seulement']) expect(other.textContent).toContain(part)
  // Nobody said how long it lasts.
  cleanup()
  open(agenda([race({ track: 'Fuji', start_ms: Date.now() - HOUR, hours: null })]))
  expect((await card('Fuji')).textContent).toContain('Commencée')
  expect((await card('Fuji')).textContent).not.toContain('de course')
})

test('only_its_author_calls_a_race_off', async () => {
  open(agenda([race(), theirs()]))
  const [mine, other] = [await card('Spa'), await card('Le Mans')]
  expect(within(mine).getByRole('button', { name: 'Retirer la course' })).toBeTruthy()
  expect(within(other).queryByRole('button', { name: 'Retirer la course' })).toBeNull()
})

test('i_answer_and_call_off', async () => {
  const calls = open(agenda([race(), theirs()]), {
    'PUT /pc/paddock/agenda/b2': [200, agenda([race(), theirs({ coming: [{ pc: 'moi', name: 'Antoine', coming: false, rev: 1 }] })])],
    'DELETE /pc/paddock/agenda/a1': [200, agenda([theirs()])],
  })
  const other = await card('Le Mans')
  const no = () => within(other).getByRole('button', { name: 'Je ne peux pas' })
  expect(no().getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(no())
  await waitFor(() => expect(no().getAttribute('aria-pressed')).toBe('true'))
  expect(sent(calls, 'PUT')).toEqual([['/pc/paddock/agenda/b2', { coming: false }]])
  fireEvent.click(within(await card('Spa')).getByRole('button', { name: 'Retirer la course' }))
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Spa' })).toBeNull())
})

test('a_race_is_proposed_at_my_time', async () => {
  const calls = open(agenda([]), { 'POST /pc/paddock/agenda': [200, agenda([race()])] })
  await screen.findByText(/Aucune course prévue/)
  fireEvent.click(screen.getByRole('button', { name: 'Proposer une course' }))
  type('Circuit', 'Spa')
  type('Départ, à ton heure', '2027-01-03T21:00')
  type('Durée', '90')
  type('Note (facultative)', 'GT3')
  fireEvent.click(screen.getByRole('button', { name: 'Proposer' }))
  expect(await screen.findByRole('heading', { name: 'Spa' })).toBeTruthy()
  expect(sent(calls, 'POST')).toEqual([['/pc/paddock/agenda', { track: 'Spa', start_ms: new Date(2027, 0, 3, 21).getTime(), hours: 1.5, note: 'GT3' }]])
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a_refusal_is_said', async () => {
  open(agenda([]), { 'POST /pc/paddock/agenda': [422, { error: 'Cette date est déjà passée' }] })
  await screen.findByText(/Aucune course prévue/)
  fireEvent.click(screen.getByRole('button', { name: 'Proposer une course' }))
  type('Circuit', 'Spa')
  type('Départ, à ton heure', '2020-01-03T21:00')
  fireEvent.click(screen.getByRole('button', { name: 'Proposer' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Cette date est déjà passée')
})

test('the_next_race_is_at_the_top_of_the_paddock', async () => {
  open(agenda([race({ id: 'old', track: 'Imola', start_ms: Date.now() - 7 * HOUR }), theirs({ start_ms: Date.now() + 2.5 * HOUR }), race()]), {}, '/paddock')
  const link = (await screen.findByText('Le Mans')).closest('a')!
  expect(link.getAttribute('href')).toBe('/paddock/calendrier')
  for (const part of ['dans 2 h', 'Tu viens ?']) expect(link.textContent).toContain(part)
  for (const track of ['Imola', 'Spa']) expect(screen.queryByText(track)).toBeNull()
  cleanup()
  open(agenda([race()]), {}, '/paddock')
  expect((await screen.findByText('Spa')).closest('a')!.textContent).not.toContain('Tu viens')
})

test('without_a_paddock_there_is_no_calendar', async () => {
  open(agenda([]), { 'GET /pc/paddock': [200, state(null)] })
  await waitFor(() => expect(where()).toBe('/paddock'))
})
