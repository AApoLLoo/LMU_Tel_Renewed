export interface TabItem<T extends string> { id: T; label: string }

export function Tabs<T extends string>({ tabs, current, onChange }: { tabs: TabItem<T>[]; current: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto rounded-xl border border-white/10 bg-black/30 p-1">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={t.id === current}
          onClick={() => onChange(t.id)}
          className={`min-h-10 shrink-0 rounded-lg px-4 text-sm font-bold uppercase italic tracking-wide transition ${
            t.id === current ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-white/10'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}
