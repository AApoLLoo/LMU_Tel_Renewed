export interface TabItem<T extends string> { id: T; label: string }

export function Tabs<T extends string>({ tabs, current, onChange }: { tabs: TabItem<T>[]; current: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto py-2">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={t.id === current}
          onClick={() => onChange(t.id)}
          className={`h-10 shrink-0 rounded-lg px-3 text-sm font-medium transition-colors duration-150 lg:px-4 ${
            t.id === current ? 'bg-ink-raised text-fg-1 shadow-[inset_0_-2px_#4f86ff]' : 'text-fg-2 hover:bg-ink-card hover:text-fg-1'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}
