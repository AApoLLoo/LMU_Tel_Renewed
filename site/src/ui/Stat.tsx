/** A small labelled figure. */
export function Stat({ label, value, tone = 'text-white' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded border border-white/5 bg-slate-900/70 p-2">
      <div className="text-xs text-slate-400">{label}</div>
      <div className={`font-mono text-lg font-bold ${tone}`}>{value}</div>
    </div>
  )
}
