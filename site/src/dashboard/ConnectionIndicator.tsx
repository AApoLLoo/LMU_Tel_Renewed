import { useEffect, useState } from 'react'
import { indicatorText, type Tone } from './indicator'
import { useLive } from '../live/useLive'
import { useDashboard } from './context'


const dot: Record<Tone, string> = {
  live: 'bg-emerald-400',
  idle: 'bg-slate-400',
  warn: 'bg-amber-400',
  error: 'bg-red-500',
}

export function ConnectionIndicator() {
  const { store } = useDashboard()
  const status = useLive(store, (s) => s.status)
  const lastDataAt = useLive(store, (s) => s.lastDataAt)
  const activeDriver = useLive(store, (s) => s.activeDriver)
  const presence = useLive(store, (s) => s.presence)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [])
  const { tone, text } = indicatorText({ status, lastDataAt, activeDriver, presence }, now)
  return (
    <div role="status" className="flex items-center gap-2 text-sm font-bold text-slate-200">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot[tone]}`} aria-hidden />
      <span>{text}</span>
    </div>
  )
}
