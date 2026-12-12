import { useEffect, type ReactNode } from 'react'

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="fbt-panel w-full max-w-md rounded-xl p-5" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-bold italic uppercase text-white">{title}</h2>
        {children}
      </div>
    </div>
  )
}
