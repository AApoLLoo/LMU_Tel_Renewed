import { useNow } from '../useNow'
import { indicatorText, type Tone } from './indicator'
import { useLive } from '../live/useLive'
import { useDashboard } from './context'


const dot: Record<Tone, string> = {
  live: 'bg-pos',
  idle: 'bg-fg-3',
  warn: 'bg-flag',
  error: 'bg-neg',
}

export function ConnectionIndicator() {
  const { store } = useDashboard()
  const status = useLive(store, (s) => s.status)
  const lastDataAt = useLive(store, (s) => s.lastDataAt)
  const activeDriver = useLive(store, (s) => s.activeDriver)
  const presence = useLive(store, (s) => s.presence)
  const now = useNow(500)
  const { tone, text } = indicatorText({ status, lastDataAt, activeDriver, presence }, now)
  return (
    <div role="status" className="flex items-center gap-2 text-sm text-fg-2">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full transition-colors duration-300 ${dot[tone]}`} aria-hidden />
      <span>{text}</span>
    </div>
  )
}
