import type { ReactNode } from 'react'

type Tone = 'info' | 'success' | 'warning' | 'danger' | 'neutral'

const tones: Record<Tone, string> = {
  info: 'text-sky-200 border-sky-500/40 bg-sky-900/30',
  success: 'text-emerald-200 border-emerald-500/40 bg-emerald-900/30',
  warning: 'text-amber-200 border-amber-500/40 bg-amber-900/30',
  danger: 'text-red-200 border-red-500/40 bg-red-900/30',
  neutral: 'text-slate-200 border-slate-500/40 bg-slate-800/60',
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-bold uppercase tracking-wider ${tones[tone]}`}>{children}</span>
}
