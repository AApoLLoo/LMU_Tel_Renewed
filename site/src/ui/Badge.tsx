import type { ReactNode } from 'react'

type Tone = 'info' | 'success' | 'warning' | 'danger' | 'neutral'

const tones: Record<Tone, string> = {
  info: 'text-rain border-rain/40 bg-rain/10',
  success: 'text-pos border-pos/40 bg-pos/10',
  warning: 'text-flag border-flag/40 bg-flag/10',
  danger: 'text-neg border-neg/40 bg-neg/10',
  neutral: 'text-fg-1 border-line bg-ink-raised',
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-bold ${tones[tone]}`}>{children}</span>
}
