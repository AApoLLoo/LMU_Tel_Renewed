import { act, renderHook } from '@testing-library/react'
import type { Stint } from '../engine/strategyEngine'
import { DEMO_MEMBERS, demoSnapshot } from '../live/demo'
import { createLiveStore } from '../live/store'
import { myTurn, reminder, useStintReminder } from './useStintReminder'

const stint = (id: number, driverId: string, over: Partial<Stint> = {}) => ({ id, driverId, isDone: false, isCurrent: false, ...over }) as Stint

test('my_turn_is_the_next_stint_i_take_over', () => {
  const stints = [stint(0, 'lea', { isDone: true }), stint(1, 'max', { isCurrent: true }), stint(2, 'max'), stint(3, 'lea'), stint(4, 'max')]
  expect(myTurn(stints, 'lea')!.id).toBe(3)
  expect(myTurn(stints, 'max')!.id, 'a double stint is not a change of driver').toBe(4)
  expect(myTurn(stints, 'zoe')).toBeUndefined()
})

test('reminded_at_30_then_10_minutes_and_again_when_pushed_back', () => {
  let told: number | null = null
  const at = (left: number) => {
    const r = reminder(left, told)
    told = r.told
    return r.due
  }
  expect([45, 30.4, 29.9, 30.2, 20, 10.1, 9.9, 9, 11].map(at)).toEqual([null, null, 30, null, null, null, 10, null, null])
  // A caution or another driver's longer stint: 24 minutes left again, then 9.
  expect([24, 9].map(at)).toEqual([30, 10])
  told = null
  expect(at(4), 'a page opened late').toBe(10)
})

test('the_driver_is_told_once_from_the_plan_on_screen', () => {
  vi.useFakeTimers()
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(4500) }, 0)
  const members = DEMO_MEMBERS.map((m) => m.username)
  const told: Record<string, string[]> = {}
  const send = () => {}
  for (const me of members) {
    const notify = (_title: string, text: string) => void (told[me] ??= []).push(text)
    renderHook(() => useStintReminder({ store, send, members, me, notify }))
  }
  act(() => { vi.advanceTimersByTime(5000) })
  vi.useRealTimers()
  // Two stints start within 30 minutes; whoever is in the car hears nothing.
  expect(told[store.getState().activeDriver!]).toBeUndefined()
  const lines = Object.values(told).flat().sort()
  expect(lines).toHaveLength(2)
  expect(lines.map((l) => l.replace(/\d\d:\d\d|\d+ min/g, '…'))).toEqual(expect.arrayContaining(['Tu prends le volant vers …, dans … (relais 5).', 'Tu prends le volant vers …, dans … (relais 6).']))
})
