// The team's chat, over any tab: a button that counts what was not read yet, and the lines.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { LiveState } from '../live/store'
import { useLive } from '../live/useLive'
import { Button } from '../ui/Button'
import { TextField } from '../ui/Field'
import { useDashboard } from './context'

const TEXT_MAX = 1000
/** The first time on this PC, what was said longer ago is not news. */
const NEWS_MS = 3_600_000
/** Sent, not said yet: with the last line and the notice there were then. */
interface Sent { text: string; after: number; notice: LiveState['notice'] }
const saidAt = (ms: number) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

export function Chat() {
  const { store, team, sendChat, me, notify } = useDashboard()
  const lines = useLive(store, (s) => s.chat)
  const notice = useLive(store, (s) => s.notice)
  const cut = useLive(store, (s) => s.status === 'reconnecting')
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [sent, setSent] = useState<Sent[]>([])
  // When the last line read was said, kept for the next time: a message may come while I am on another page.
  const key = `nmfs.chat.${team.id}`
  const [read, setRead] = useState(() => Number(localStorage.getItem(key)) || Date.now() - NEWS_MS)
  const last = lines?.at(-1)?.at_ms ?? 0
  if (open && read < last) setRead(last)
  useEffect(() => localStorage.setItem(key, String(read)), [key, read])
  const unread = lines?.filter((l) => l.at_ms > read).length ?? 0

  // Refused by the server, or perhaps lost with the connection: given back to be sent again.
  const unsaid = sent.filter((m) => !lines?.some((l) => l.at_ms > m.after && l.text === m.text))
  const back = unsaid.filter((m) => cut || (notice && notice !== m.notice))
  if (back.length || unsaid.length < sent.length) {
    setSent(unsaid.filter((m) => !back.includes(m)))
    if (back.length) setText([...back.map((m) => m.text), text].filter(Boolean).join(' '))
  }

  // Said while this page is not looked at: Windows says it. What was there at first is not news.
  const heard = useRef<number | null>(null)
  useEffect(() => {
    if (!lines) return
    const news = lines.filter((l) => l.at_ms > (heard.current ?? Infinity) && l.from !== me).at(-1)
    heard.current = Math.max(heard.current ?? 0, last)
    if (news && !document.hasFocus()) notify?.(`Message de ${news.from}`, news.text)
  }, [lines, last, me, notify])

  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [open, lines])
  const say = (e: FormEvent) => {
    e.preventDefault()
    const said = text.trim()
    if (!said || !sendChat?.(said)) return
    setSent([...sent, { text: said, after: last, notice }])
    setText('')
  }
  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2">
      {open && (
        <section aria-label="Chat" className="pop nmfs-panel flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-3 p-4 text-sm shadow-xl">
          <div ref={log} role="log" className="flex max-h-72 flex-col gap-2 overflow-y-auto">
            {lines?.length
              ? lines.map((l, i) => <p key={`${l.at_ms} ${i}`} className="break-words text-fg-1"><b className="font-semibold">{l.from}</b> <span className="text-xs tabular-nums text-fg-3">{saidAt(l.at_ms)}</span><br />{l.text}</p>)
              : <p className="text-fg-2">Aucun message pour l'instant.</p>}
          </div>
          <form className="flex items-end gap-2" onSubmit={say}>
            <div className="min-w-0 flex-1"><TextField label="Message" autoComplete="off" maxLength={TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} /></div>
            <Button variant="primary" type="submit" disabled={!text.trim()}>Envoyer</Button>
          </form>
        </section>
      )}
      <Button variant={unread ? 'primary' : 'secondary'} className="shadow-xl" aria-expanded={open} aria-label={unread ? `Chat, ${unread} ${unread > 1 ? 'nouveaux messages' : 'nouveau message'}` : 'Chat'} onClick={() => setOpen(!open)}>
        {open ? 'Fermer le chat' : unread ? `Chat (${unread})` : 'Chat'}
      </Button>
    </div>
  )
}
