import type { HTMLAttributes, ReactNode } from 'react'

export type CardVariant = 'default' | 'alert' | 'info'

const accent: Record<CardVariant, string> = {
  default: 'border-l-slate-600',
  alert: 'border-l-red-500 bg-red-950/30',
  info: 'border-l-sky-500',
}

/** The one card of the site: a panel with an optional title and a coloured edge. */
export function Card({ variant = 'default', title, className = '', children, ...rest }: { variant?: CardVariant; title?: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <section className={`fbt-panel rounded-xl border-l-4 p-4 ${accent[variant]} ${className}`} {...rest}>
      {title && <h2 className="mb-2 text-xs font-bold uppercase tracking-widest text-slate-300">{title}</h2>}
      {children}
    </section>
  )
}
