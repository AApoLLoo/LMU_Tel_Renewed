/** The parts of a view, one shown at a time. */
export function Chips<T extends string>({ label, items, value, onChange }: { label: string; items: { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  if (items.length < 2) return null
  return (
    <div role="group" aria-label={label} className="flex w-fit max-w-full flex-wrap gap-1 rounded-[10px] bg-ink-card p-1">
      {items.map((i) => (
        <button key={i.id} type="button" aria-pressed={i.id === value} onClick={() => onChange(i.id)}
          className={`min-h-9 rounded-md px-3 text-sm transition-colors duration-150 ${i.id === value ? 'bg-ink-hover text-fg-1' : 'text-fg-3 hover:text-fg-1'}`}>
          {i.label}
        </button>
      ))}
    </div>
  )
}
