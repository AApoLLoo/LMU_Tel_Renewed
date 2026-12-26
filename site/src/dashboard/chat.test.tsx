import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createLiveStore } from '../live/store'
import type { ChatLine, SiteEvent } from '../protocol'
import { Chat } from './Chat'
import { DashboardContext, type DashboardValue } from './context'

const NOW = Date.now()
/** Said `minute` minutes from now. */
const line = (text: string, minute: number): ChatLine => ({ from: 'léa', text, at_ms: NOW + minute * 60_000 })
const snapshot = (chat: ChatLine[]): SiteEvent => ({
  t: 'snapshot', session: null, laps: [], stints: [], averages: { fuel_per_lap: null, ve_per_lap: null, lap_time: null, laps_used: 0 }, presence: [], active_driver: null,
  strategy: { version: 0, plan: {}, edited_by: null }, chat, car: null, field: null, env: null, field_history: { laps: [], stops: [] }, cautions: [],
})

function open(sendChat = vi.fn(() => true), more: Partial<DashboardValue> = {}) {
  const store = createLiveStore()
  render(<DashboardContext.Provider value={{ store, team: { id: 'nmfs', role: null }, members: [], editStrategy: () => {}, sendChat, ...more }}><Chat /></DashboardContext.Provider>)
  return { store, sendChat, hear: (e: SiteEvent) => act(() => store.apply(e, 0)) }
}
beforeEach(() => localStorage.clear())
const button = () => screen.getByRole('button', { name: /^Chat/ })

test('chat_lines_arrive_and_are_counted', () => {
  const { hear } = open()
  hear(snapshot([line('avant', -90)]))
  expect(button().getAttribute('aria-label')).toBe('Chat')
  hear({ t: 'chat', ...line('box ce tour', 2) })
  expect(button().getAttribute('aria-label')).toBe('Chat, 1 nouveau message')
  fireEvent.click(button())
  expect([...screen.getByRole('log').children].map((l) => l.textContent)).toEqual([expect.stringMatching(/léa.*avant/), expect.stringMatching(/léa.*box ce tour/)])
  hear({ t: 'chat', ...line('vu', 3) })
  fireEvent.click(button())
  expect(button().getAttribute('aria-label')).toBe('Chat')
  // Said while the connection was lost.
  hear(snapshot([line('vu', 3), line('un', 4), line('deux', 5)]))
  expect(button().getAttribute('aria-label')).toBe('Chat, 2 nouveaux messages')
})

test('what_was_said_while_the_page_was_elsewhere_is_new', () => {
  open().hear(snapshot([line('avant', -90)]))
  cleanup()
  const { hear } = open()
  hear(snapshot([line('avant', -90), line('box ce tour', 2)]))
  expect(button().getAttribute('aria-label')).toBe('Chat, 1 nouveau message')
  fireEvent.click(button())
  cleanup()
  open().hear(snapshot([line('avant', -90), line('box ce tour', 2)]))
  expect(button().getAttribute('aria-label')).toBe('Chat')
})

test('the_first_message_of_all_is_new', () => {
  const { hear } = open()
  hear(snapshot([]))
  hear({ t: 'chat', ...line('salut', 2) })
  expect(button().getAttribute('aria-label')).toBe('Chat, 1 nouveau message')
})

test('a_message_is_told_outside_a_page_nobody_looks_at', () => {
  const notify = vi.fn()
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const { hear } = open(undefined, { me: 'max', notify })
  hear(snapshot([line('avant', 1)]))
  expect(notify).not.toHaveBeenCalled()
  hear({ t: 'chat', ...line('box ce tour', 2) })
  expect(notify.mock.calls).toEqual([['Message de léa', 'box ce tour']])
  hear({ t: 'chat', ...line('ok', 3), from: 'max' })
  // The same lines, after the connection was lost.
  hear(snapshot([line('avant', 1), line('box ce tour', 2), { ...line('ok', 3), from: 'max' }]))
  focus.mockReturnValue(true)
  hear({ t: 'chat', ...line('vu', 4) })
  expect(notify).toHaveBeenCalledTimes(1)
  focus.mockRestore()
})

test('a_message_is_sent_and_the_field_emptied', () => {
  const { sendChat } = open()
  fireEvent.click(button())
  const field = screen.getByLabelText('Message') as HTMLInputElement
  const say = (text: string) => {
    fireEvent.change(field, { target: { value: text } })
    fireEvent.submit(field.form!)
  }
  say('   ')
  expect(sendChat).not.toHaveBeenCalled()
  say(' box au tour 30 ')
  expect(sendChat).toHaveBeenCalledWith('box au tour 30')
  expect(field.value).toBe('')
  // Off line, it is still there to send again.
  sendChat.mockReturnValue(false)
  say('encore')
  expect(field.value).toBe('encore')
})

test('a_message_that_is_not_said_comes_back', () => {
  const { store, hear } = open()
  hear(snapshot([line('ok', -90)]))
  act(() => store.setNotice('Pour autre chose', 0))
  fireEvent.click(button())
  const field = screen.getByLabelText('Message') as HTMLInputElement
  const type = (value: string) => fireEvent.change(field, { target: { value } })
  const say = (text: string) => {
    type(text)
    fireEvent.submit(field.form!)
  }
  say('box')
  say('ok')
  hear({ t: 'chat', ...line('box', 1) })
  expect(field.value).toBe('')
  type('et')
  act(() => store.setNotice('Trop de messages à la suite', 0))
  expect(field.value).toBe('ok et')
  // Given back once, and what was said never is.
  type('')
  act(() => store.setNotice('Pour autre chose encore', 0))
  expect(field.value).toBe('')
  say('ok')
  hear({ t: 'chat', ...line('ok', 2) })
  act(() => store.setNotice('Pour autre chose toujours', 0))
  expect(field.value).toBe('')
  // Nobody knows whether it went out before the cut.
  say('tour 30')
  act(() => store.setStatus('reconnecting'))
  expect(field.value).toBe('tour 30')
})
