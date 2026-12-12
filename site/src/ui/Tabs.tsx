export interface TabItem<T extends string> { id: T; label: string }

export function Tabs<T extends string>({ tabs, current, onChange }: { tabs: TabItem<T>[]; current: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={t.id === current}
          onClick={() => onChange(t.id)}
          className={`h-8 shrink-0 rounded-lg px-3 text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fbt ${
            t.id === current ? 'bg-ink-raised text-fg-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]' : 'text-fg-2 hover:text-fg-1'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}
