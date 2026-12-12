import type { ReactNode } from 'react'

type Tone = 'info' | 'success' | 'warning' | 'danger' | 'neutral'

const tones: Record<Tone, string> = {
  info: 'text-fbt bg-fbt/10',
  success: 'text-pos bg-pos/10',
  warning: 'text-flag bg-flag/10',
  danger: 'text-neg bg-neg/10',
  neutral: 'text-fg-2 bg-ink-raised',
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex h-5 items-center gap-1 rounded px-1.5 text-xs font-medium ${tones[tone]}`}>{children}</span>
}
