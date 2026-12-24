import type { ReactNode } from 'react'

/** A keyboard key, as shown next to a shortcut. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-ink-raised px-1.5 py-0.5 font-mono text-xs text-fg-1">{children}</kbd>
}
