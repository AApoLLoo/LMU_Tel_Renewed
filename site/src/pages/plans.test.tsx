import { screen, within } from '@testing-library/react'
import type { Seal } from '../protocol'
import { renderApp, server } from '../test/app'
import { garage, info, live, seal, state } from '../test/paddock'

const done = (planned: number[], stops: number[], s: Partial<Seal> = {}) => seal({ opened: true, over: true, plan: { stops: planned, laps: 187 }, stops, laps: 185, class_position: 2, ...s })

function open(mine: Seal | null, garages: ReturnType<typeof garage>[], team = 'seul') {
  server({ 'GET /pc/paddock': [200, state(info({ garages }))], [`GET /api/teams/${team}/seal`]: [200, mine] })
  renderApp('/paddock/plans')
}
const rows = async (names: string[]) => {
  for (const name of names) await screen.findByRole('heading', { name })
  return screen.getAllByRole('article')
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nmfs.token', 'jwt')
  localStorage.setItem('nmfs.solo', '1')
})
afterEach(() => vi.unstubAllGlobals())

test('the_plans_of_the_paddock_side_by_side', async () => {
  open(done([30, 60, 90], [40, 70, 99], { class_position: 7 }), [
    garage({ id: 'a', name: 'Rien' }),
    garage({ id: 'b', name: 'Vortex', live: live({ class: 'LMGT3' }), seal: done([30, 60, 90], [29, 60, 93]) }),
  ])
  const [first, second, ...more] = await rows(['Vortex', 'Antoine'])
  expect(more).toHaveLength(0)
  expect(within(first!).getByRole('heading').textContent).toBe('Vortex')
  for (const part of ['Le plan le plus juste', 'P2', 'GT3', 'Le Mans', '187 tours', '185 tours', '3 arrêts prévus, 3 faits, à 1,3 tour près. 2 tours de moins que prévu.']) expect(first!.textContent).toContain(part)
  expect(second!.textContent).toContain('P7')
  expect(second!.textContent).not.toContain('Le plan le plus juste')
  // The stops, for who does not see the lines.
  expect(within(first!).getByRole('img', { name: 'Prévu : arrêts aux tours 30, 60 et 90, sur 187 tours' })).toBeTruthy()
  expect(within(first!).getByRole('img', { name: 'Fait : arrêts aux tours 29, 60 et 93, sur 185 tours' })).toBeTruthy()
})

test('a_sealed_plan_shows_only_its_lap', async () => {
  open(seal({ plan: { stops: [31], laps: 62 }, lap: 2 }), [garage({ name: 'Vortex', seal: seal({ lap: 5 }) })])
  const [mine, theirs] = await rows(['Vortex', 'Antoine'])
  expect(theirs!.textContent).toContain('Plan sous scellés depuis le tour 5')
  // My own is no secret for me, but this page is the one shown around.
  expect(mine!.textContent).toContain('Plan sous scellés depuis le tour 2')
  expect(document.body.textContent).not.toMatch(/31|62/)
  expect(screen.queryByText('Le plan le plus juste')).toBeNull()
})

test('without_a_plan_the_page_says_how', async () => {
  open(null, [garage()])
  expect(await screen.findByText(/onglet Stratégie/)).toBeTruthy()
})
