import { act, renderHook } from '@testing-library/react'
import { DEMO_MEMBERS, demoSnapshot } from '../live/demo'
import { createLiveStore } from '../live/store'
import { DEFAULT_PLAN, type RacePlan } from './plan'
import { useFreezePlan } from './useFreezePlan'

test('freezes_the_current_stint_once', () => {
  const store = createLiveStore()
  const snap = demoSnapshot(4500)
  store.apply({ t: 'snapshot', ...snap, strategy: { version: 2, plan: DEFAULT_PLAN, edited_by: null } }, 0)
  const send = vi.fn<(base: number, plan: RacePlan) => void>()
  const hook = renderHook(() => useFreezePlan(store, send, DEMO_MEMBERS.map((m) => m.username)))
  expect(send).toHaveBeenCalledTimes(1)
  const [base, plan] = send.mock.calls[0]!
  expect(base).toBe(2)
  expect(plan.frozen.session).toBe(snap.session!.session_id)
  expect(Object.keys(plan.frozen.stints)).toEqual([String(snap.stints.length - 1)])
  // New data while the write is on its way, then the server's echo: nothing more to write.
  act(() => store.apply({ t: 'car', ...snap.car! }, 1000))
  hook.rerender()
  act(() => store.apply({ t: 'strategy', version: 3, plan, edited_by: 'max' }, 2000))
  hook.rerender()
  expect(send).toHaveBeenCalledTimes(1)
})
