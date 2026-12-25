/** The logo, breathing while something loads. */
export function Loading({ className = '' }: { className?: string }) {
  return (
    <div role="status" className={`loading flex items-center gap-3 text-sm text-fg-2 ${className}`}>
      <img src="/logo.png" alt="" width={24} height={24} className="size-6" />
      Chargement…
    </div>
  )
}
