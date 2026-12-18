import { act, renderHook } from '@testing-library/react'
import { createLiveStore } from '../live/store'
import { parsePlan, setRace, type RacePlan } from './plan'
import { useStrategy } from './useStrategy'

function setup() {
  const store = createLiveStore()
  store.apply({ t: 'strategy', version: 3, plan: { schema: 1 }, edited_by: 'lea' }, 0)
  const send = vi.fn<(base: number, plan: RacePlan) => void>()
  const hook = renderHook(() => useStrategy(store, send))
  // What the server does with an accepted edit: broadcast it, keys possibly reordered.
  const echo = (version: number, plan: RacePlan, by = 'max') =>
    act(() => store.apply({ t: 'strategy', version, plan: Object.fromEntries(Object.entries(plan).reverse()), edited_by: by }, 0))
  return { store, send, hook, echo }
}

test('edit_sends_current_version', () => {
  const { send, hook } = setup()
  expect(hook.result.current.version).toBe(3)
  expect(hook.result.current.editedBy).toBe('lea')
  act(() => hook.result.current.edit((p) => setRace(p, { tank_l: 100 })))
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0]![0]).toBe(3)
  expect(send.mock.calls[0]![1].race.tank_l).toBe(100)
  expect(hook.result.current.canUndo).toBe(true)
})

test('undo_sends_previous_plan', () => {
  const { send, hook, echo } = setup()
  act(() => hook.result.current.edit((p) => setRace(p, { tank_l: 100 })))
  echo(4, send.mock.calls[0]![1])
  expect(hook.result.current.plan.race.tank_l).toBe(100)
  expect(hook.result.current.canUndo).toBe(true)
  act(() => hook.result.current.undo())
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[1]![0]).toBe(4)
  expect(send.mock.calls[1]![1].race.tank_l).toBe(90)
  echo(5, send.mock.calls[1]![1])
  expect(hook.result.current.canUndo).toBe(false)
})

test('conflict_adopts_current_and_clears_undo', () => {
  const { store, send, hook, echo } = setup()
  act(() => hook.result.current.edit((p) => setRace(p, { tank_l: 100 })))
  echo(4, send.mock.calls[0]![1])
  act(() => hook.result.current.edit((p) => setRace(p, { tank_l: 80 })))
  // Someone else's edit landed first: the server answers with a conflict carrying their plan.
  const theirs = setRace(parsePlan({}), { duration_h: 6 })
  act(() => store.apply({ t: 'strategy', version: 5, plan: theirs, edited_by: 'lea' }, 0))
  expect(hook.result.current.plan).toEqual(theirs)
  expect(hook.result.current.version).toBe(5)
  expect(hook.result.current.canUndo).toBe(false)
})

test('rapid_edits_queue_until_echo', () => {
  const { send, hook, echo } = setup()
  act(() => hook.result.current.edit((p) => setRace(p, { tank_l: 100 })))
  act(() => hook.result.current.edit((p) => setRace(p, { pit_time_s: 70 })))
  expect(send).toHaveBeenCalledTimes(1)
  echo(4, send.mock.calls[0]![1])
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[1]![0]).toBe(4)
  expect(send.mock.calls[1]![1].race).toMatchObject({ tank_l: 100, pit_time_s: 70 })
})

test('apply_keeps_undo_and_skips_an_unchanged_plan', () => {
  const { send, hook, echo } = setup()
  act(() => hook.result.current.apply((p) => setRace(p, { tank_l: 100 })))
  expect(send).toHaveBeenCalledTimes(1)
  // Written for the team, not a gesture of this screen: nothing to undo.
  expect(hook.result.current.canUndo).toBe(false)
  echo(4, send.mock.calls[0]![1])
  act(() => hook.result.current.apply((p) => p))
  expect(send).toHaveBeenCalledTimes(1)
})
