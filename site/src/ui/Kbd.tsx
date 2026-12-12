import type { ReactNode } from 'react'

/** A keyboard key, as shown next to a shortcut. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-block h-[18px] min-w-[18px] rounded border border-b-2 border-[rgba(238,240,245,0.16)] px-1 text-center font-mono text-[11px] leading-4 text-fg-2">{children}</kbd>
}
