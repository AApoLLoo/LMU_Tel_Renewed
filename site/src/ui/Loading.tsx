/** The team's mark, its bars rising in turn while something loads. */
export function Loading({ className = '' }: { className?: string }) {
  return (
    <div role="status" className={`fbt-loading flex items-center gap-3 text-sm text-fg-2 ${className}`}>
      <span className="fbt-mark" aria-hidden><i className="bg-[#2563eb]" /><i className="bg-fg-1" /><i className="bg-[#dc2626]" /></span>
      Chargement…
    </div>
  )
}
