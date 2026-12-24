// The channels of the two laps, one under the other along the same distance, with one cursor through all of them.
import { memo, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { CHANNELS, resample, WHEELS, type Channel } from '../../engine/channels'
import type { Aligned, Corner, Trace } from '../../engine/traces'

const W = 1000
const LAP = '#4f86ff'
const REF = '#8492a9'
/** One colour per wheel, the drivers' palette: readable with any colour vision. */
const WHEEL_COLORS = ['#4f86ff', '#c98500', '#00a3b4', '#d0427e']
/** Below this many seconds the gap fills its chart with noise. */
const GAP_SPAN_S = 0.05
/** A drag shorter than this share of the width is a click. */
const DRAG = 0.01

interface Line { label: string; color: string; values: number[] }
interface Row { id: string; label: string; unit: string; digits: number; tall?: boolean; zero?: boolean; range?: [number, number]; lines: Line[] | null }

const fmt = (v: number, digits: number) => Number(v.toFixed(digits)).toFixed(digits).replace('-', '−')

/** What the chart's height covers: what is visible, or the channel's own range. */
function extent(row: Row, from: number, to: number): [number, number] {
  if (row.range) return row.range
  let lo = Infinity
  let hi = -Infinity
  for (const { values } of row.lines!) for (let i = from; i <= to; i++) { lo = Math.min(lo, values[i]!); hi = Math.max(hi, values[i]!) }
  const lack = row.zero ? Math.max(0, GAP_SPAN_S - (hi - lo)) : 0
  return [lo - lack / 2, hi + lack / 2]
}

const Chart = memo(function Chart({ row, from, to }: { row: Row; from: number; to: number }) {
  const id = `gap-${row.id}`
  const h = 100
  const seen = row.lines!.map((l) => l.values.slice(from, to + 1))
  const [lo, hi] = extent(row, from, to)
  const x = (i: number) => (i / Math.max(1, to - from)) * W
  const y = (v: number) => (hi === lo ? h / 2 : h - 3 - ((v - lo) / (hi - lo)) * (h - 6))
  const path = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const zeroAt = Math.max(0, Math.min(h, y(0)))
  return (
    <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" className={`block w-full ${row.tall ? 'h-28' : 'h-20'}`}>
      {row.zero && (
        <>
          <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2={h}>
            <stop offset={zeroAt / h} stopColor="#f87171" stopOpacity=".28" /><stop offset={zeroAt / h} stopColor="#34d399" stopOpacity=".28" />
          </linearGradient>
          <path d={`${path(seen[0]!)}L${W} ${zeroAt}L0 ${zeroAt}Z`} fill={`url(#${id})`} />
        </>
      )}
      {lo < 0 && hi > 0 && <line x1="0" x2={W} y1={zeroAt} y2={zeroAt} stroke="rgba(148,163,184,.35)" vectorEffect="non-scaling-stroke" />}
      {seen.map((values, k) => (
        <path key={k} aria-label={row.lines![k]!.label} d={path(values)} fill="none" stroke={row.lines![k]!.color} strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  )
})

/** `wheel`: null shows the four wheels of the lap, a number that wheel against the reference. */
export function Curves({ a, lap, reference, corners, channels, wheel, cursor, range, onCursor, onRange }: {
  a: Aligned; lap: Trace; reference: Trace; corners: Corner[]; channels: string[]; wheel: number | null
  cursor: number; range: [number, number]; onCursor: (i: number) => void; onRange: (r: [number, number] | null) => void
}) {
  const [from, to] = range
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null)

  const rows = useMemo<Row[]>(() => {
    const both = (c: Channel, w: number, name: string): Line[] | null => {
      const mine = resample(lap.samples, a.d, c, w)
      const theirs = resample(reference.samples, a.d, c, w)
      return mine && [...(theirs ? [{ label: `${name}, référence`, color: REF, values: theirs }] : []), { label: `${name}, tour comparé`, color: LAP, values: mine }]
    }
    const row = (c: Channel): Row => {
      const base = { id: c.id, unit: c.unit, digits: c.digits, range: c.range }
      const label = c.family === 'Freins' ? `${c.label} des freins` : c.label
      if (!c.wheels) return { ...base, label, lines: both(c, 0, label) }
      if (wheel !== null) return { ...base, label: `${label}, ${WHEELS[wheel]!.toLowerCase()}`, lines: both(c, wheel, label) }
      const lines = WHEELS.flatMap((name, w) => {
        const values = resample(lap.samples, a.d, c, w)
        return values ? [{ label: `${label}, ${name.toLowerCase()}`, color: WHEEL_COLORS[w]!, values }] : []
      })
      return { ...base, label, lines: lines.length ? lines : null }
    }
    return [
      { id: 'gap', label: 'Écart cumulé', unit: 's', digits: 2, tall: true, zero: true, lines: [{ label: 'Écart cumulé', color: '#f8fafc', values: a.delta }] },
      ...CHANNELS.filter((c) => channels.includes(c.id)).map(row),
    ]
  }, [a, lap, reference, channels, wheel])

  const scales = useMemo(() => rows.map((r) => {
    if (!r.lines) return ''
    const [lo, hi] = extent(r, from, to)
    return `de ${fmt(lo, r.digits)} à ${fmt(hi, r.digits)}`
  }), [rows, from, to])
  const at = Math.min(a.d.length - 1, Math.max(0, Math.round(cursor)))
  const pct = (i: number) => `${((i - from) / Math.max(1, to - from)) * 100}%`
  const inside = (i: number) => i >= from && i <= to
  const shareOf = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return r.width > 0 ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0
  }
  const indexOf = (share: number) => Math.round(from + share * (to - from))
  const keys = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1
    const next = { ArrowLeft: at - step, ArrowRight: at + step, Home: from, End: to }[e.key]
    if (next === undefined) return
    e.preventDefault()
    onCursor(Math.min(to, Math.max(from, next)))
  }

  return (
    <div>
      <div className="relative mb-1 h-5 text-xs text-fg-3" aria-hidden>
        {corners.map((c) => {
          const i = a.d.indexOf(c.apex)
          return inside(i) && <span key={c.n} className="absolute -translate-x-1/2" style={{ left: pct(i) }}>V{c.n}</span>
        })}
      </div>
      <div role="slider" tabIndex={0} aria-label="Curseur le long du tour" aria-valuemin={Math.round(a.d[from]!)} aria-valuemax={Math.round(a.d[to]!)}
        aria-valuenow={Math.round(a.d[at]!)} aria-valuetext={`${Math.round(a.d[at]!)} m`}
        className="relative cursor-crosshair touch-pan-y select-none" onKeyDown={keys}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId)
          const s = shareOf(e)
          setDrag({ start: s, end: s })
        }}
        onPointerMove={(e) => {
          const s = shareOf(e)
          onCursor(indexOf(s))
          if (drag) setDrag({ ...drag, end: s })
        }}
        onPointerUp={() => {
          if (drag && Math.abs(drag.end - drag.start) > DRAG) {
            const [i, j] = [indexOf(Math.min(drag.start, drag.end)), indexOf(Math.max(drag.start, drag.end))]
            if (j - i > 2) onRange([i, j])
          }
          setDrag(null)
        }}
        onPointerCancel={() => setDrag(null)}
        onDoubleClick={() => onRange(null)}>
        {rows.map((r, k) => (
          <div key={r.id} className="border-t border-line pb-1 pt-2">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
              <span className="text-fg-2">{r.label}<span className="text-xs text-fg-3"> {scales[k]} {r.unit}</span></span>
              {r.lines && (
                <span className="flex gap-4 font-mono">
                  {r.lines.map((l) => (
                    <span key={l.label} className="flex items-center gap-1.5">
                      <i aria-hidden className="h-0.5 w-3 rounded-full" style={{ backgroundColor: l.color }} />
                      {fmt(l.values[at]!, r.digits)}
                    </span>
                  ))}
                </span>
              )}
            </div>
            {r.lines ? <Chart row={r} from={from} to={to} /> : <p className="py-3 text-sm text-fg-3">Pas de donnée : le jeu n'a rien envoyé sur ce tour.</p>}
          </div>
        ))}
        {corners.map((c) => {
          const i = a.d.indexOf(c.apex)
          return inside(i) && <i key={c.n} aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-line" style={{ left: pct(i) }} />
        })}
        {inside(at) && <i aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-fg-1" style={{ left: pct(at) }} />}
        {drag && Math.abs(drag.end - drag.start) > DRAG && (
          <i aria-hidden className="pointer-events-none absolute inset-y-0 bg-us/20" style={{ left: `${Math.min(drag.start, drag.end) * 100}%`, width: `${Math.abs(drag.end - drag.start) * 100}%` }} />
        )}
      </div>
    </div>
  )
}
