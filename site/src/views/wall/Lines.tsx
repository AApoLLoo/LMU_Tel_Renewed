interface Series { label: string; color: string; points: { x: number; y: number }[]; dashed?: boolean }

const W = 300
const H = 80

/** Lines on shared axes, with the lowest and highest value written at the left edge. */
export function Lines({ series, unit, span = (from, to) => `tours ${from}–${to}` }: { series: Series[]; unit: (v: number) => string; span?: (from: number, to: number) => string }) {
  const drawn = series.filter((s) => s.points.length >= 2)
  if (!drawn.length) return <p className="py-6 text-center text-xs text-fg-3">Deux tours vus par cette page, et la courbe s’affiche</p>
  const all = drawn.flatMap((s) => s.points)
  const [x0, x1] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))]
  const [y0, y1] = [Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))]
  const sx = (x: number) => (x1 === x0 ? W / 2 : ((x - x0) / (x1 - x0)) * W)
  const sy = (y: number) => (y1 === y0 ? H / 2 : H - 4 - ((y - y0) / (y1 - y0)) * (H - 8))
  return (
    <div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-20 w-full">
          {drawn.map((s) => (
            <polyline key={s.label} aria-label={s.label} fill="none" stroke={s.color} strokeWidth={1.5} strokeDasharray={s.dashed ? '3 3' : undefined}
              vectorEffect="non-scaling-stroke" points={s.points.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')} />
          ))}
        </svg>
        <span className="absolute left-0 top-0 font-mono text-[11px] text-fg-3">{unit(y1)}</span>
        <span className="absolute bottom-0 left-0 font-mono text-[11px] text-fg-3">{unit(y0)}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-3 text-xs text-fg-3">
        {drawn.map((s) => <span key={s.label}><i className="mr-1 inline-block h-0.5 w-3 align-middle" style={{ backgroundColor: s.color }} />{s.label}</span>)}
        <span className="ml-auto font-mono">{span(x0, x1)}</span>
      </div>
    </div>
  )
}
