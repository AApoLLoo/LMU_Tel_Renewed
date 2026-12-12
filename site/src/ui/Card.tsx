import type { HTMLAttributes, ReactNode } from 'react'

export type CardVariant = 'default' | 'alert'

const surface: Record<CardVariant, string> = {
  default: 'bg-ink-card border-line',
  alert: 'bg-neg/10 border-neg/35',
}

/** The one card of the site: a quiet panel with an optional title; `alert` for errors and dangerous actions. */
export function Card({ variant = 'default', title, className = '', children, ...rest }: { variant?: CardVariant; title?: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <section className={`rounded-[14px] border p-5 ${surface[variant]} ${className}`} {...rest}>
      {title && <h2 className="mb-3 text-[13px] font-medium text-fg-1">{title}</h2>}
      {children}
    </section>
  )
}
