// The calls log under the decision banner: one line per call, with the time it came up and a flag-colour square.
import { Button } from '../../ui/Button'

export interface Call {
  at: string
  flag: 'yellow' | 'white' | 'rain' | 'red'
  title: string
  text: string
  action?: { label: string; run: () => void }
}

const FLAG: Record<Call['flag'], string> = { yellow: 'bg-flag', white: 'bg-fg-1', rain: 'bg-rain', red: 'bg-neg' }

export function Calls({ items }: { items: Call[] }) {
  if (!items.length) {
    return (
      <div className="flex items-center gap-2 rounded-[14px] border border-line bg-ink-card px-5 py-3 text-fg-2">
        <span className="size-2 rounded-full bg-pos" aria-hidden />Rien à décider
      </div>
    )
  }
  return (
    <section aria-label="Appels" className="rounded-[14px] border border-line bg-ink-card px-5 py-1">
      <ul>
        {items.map((c) => (
          <li key={c.title} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 last:border-0">
            <span className="font-mono text-xs text-fg-3">{c.at}</span>
            <span className={`size-2.5 rounded-sm ${FLAG[c.flag]}`} aria-hidden />
            <span className="font-medium">{c.title}</span>
            <span className="text-fg-2">{c.text}</span>
            {c.action && <Button className="ml-auto" onClick={c.action.run}>{c.action.label}</Button>}
          </li>
        ))}
      </ul>
    </section>
  )
}
