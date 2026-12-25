import type { HTMLAttributes, ReactNode } from 'react'

export type CardVariant = 'default' | 'alert' | 'info'

const edge: Record<CardVariant, string> = {
  default: '',
  alert: 'border-neg/50',
  info: 'border-rain/50',
}

/** The one card of the site: a panel with an optional title. */
export function Card({ variant = 'default', title, className = '', children, ...rest }: { variant?: CardVariant; title?: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <section className={`nmfs-panel p-4 ${edge[variant]} ${className}`} {...rest}>
      {title && <h2 className="mb-2 text-sm font-medium text-fg-2">{title}</h2>}
      {children}
    </section>
  )
}
