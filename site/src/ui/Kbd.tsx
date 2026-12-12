import type { ReactNode } from 'react'

/** A keyboard key, as shown next to a shortcut. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-slate-500 bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-200">{children}</kbd>
}
