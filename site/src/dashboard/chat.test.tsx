import { act, fireEvent, render, screen } from '@testing-library/react'
import { createLiveStore } from '../live/store'
import type { ChatLine, SiteEvent } from '../protocol'
import { Chat } from './Chat'
import { DashboardContext } from './context'

const line = (text: string, at_ms: number): ChatLine => ({ from: 'léa', text, at_ms })
const snapshot = (chat: ChatLine[]): SiteEvent => ({
  t: 'snapshot', session: null, laps: [], stints: [], averages: { fuel_per_lap: null, ve_per_lap: null, lap_time: null, laps_used: 0 }, presence: [], active_driver: null,
  strategy: { version: 0, plan: {}, edited_by: null }, chat, car: null, field: null, env: null, field_history: { laps: [], stops: [] },
})

function open(sendChat = vi.fn(() => true)) {
  const store = createLiveStore()
  render(<DashboardContext.Provider value={{ store, team: { id: 'nmfs', role: null }, members: [], editStrategy: () => {}, sendChat }}><Chat /></DashboardContext.Provider>)
  return { sendChat, hear: (e: SiteEvent) => act(() => store.apply(e, 0)) }
}
const button = () => screen.getByRole('button', { name: /^Chat/ })

test('chat_lines_arrive_and_are_counted', () => {
  const { hear } = open()
  hear(snapshot([line('avant', 1)]))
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

test('the_first_message_of_all_is_new', () => {
  const { hear } = open()
  hear(snapshot([]))
  hear({ t: 'chat', ...line('salut', 2) })
  expect(button().getAttribute('aria-label')).toBe('Chat, 1 nouveau message')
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
