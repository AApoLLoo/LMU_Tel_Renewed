/** A small labelled figure. */
export function Stat({ label, value, tone = 'text-fg-1' }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <div className="text-xs text-fg-3">{label}</div>
      <div className={`mt-0.5 font-mono text-lg font-medium leading-6 ${tone}`}>{value}</div>
    </div>
  )
}
