import { useEffect, type ReactNode } from 'react'

/** `wide`: for a picture rather than a question. */
export function Modal({ title, onClose, wide = false, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`pop nmfs-panel w-full p-5 ${wide ? 'max-h-full max-w-5xl overflow-y-auto' : 'max-w-md'}`} onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-semibold italic text-fg-1">{title}</h2>
        {children}
      </div>
    </div>
  )
}
