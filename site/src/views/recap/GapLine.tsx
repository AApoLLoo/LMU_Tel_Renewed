// The race in one stroke: how far the cars around us were, lap after lap. Zero is us.
import { useState, type PointerEvent } from 'react'
import { WAITING } from '../../format'
import type { Judged, Replay } from '../../engine/replay'
import { shortClock, ticksOf } from './axis'

const W = 1000
const H = 200
/** Checked against the panel for a colour-blind reader; blue stays ours. */
const COLORS = ['#e76624', '#00a888', '#d28e05', '#e24d8b']
const YELLOW = '#fbbf24'
const STEPS_S = [1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1200, 3600]
const STEPS_T = [60, 120, 300, 600, 900, 1800, 3600, 7200, 14_400]

const away = (gap: number | undefined) => (gap === undefined ? WAITING : `${Math.abs(gap).toFixed(1)} s ${gap > 0 ? 'devant' : 'derrière'}`)

/** `t`: the moment shown when nothing is pointed at. */
export function GapLine({ r, rivals, t, onJump }: { r: Replay; rivals: Judged[]; t: number; onJump: (t: number) => void }) {
  const [pointed, setPointed] = useState<number | null>(null)
  const drawn = rivals.filter((v) => v.gaps.length > 1)
  if (!drawn.length) return <p className="py-6 text-center text-sm text-fg-3">Aucune voiture de la classe n’a fini assez près de nous.</p>
  const all = drawn.flatMap((v) => v.gaps.map((g) => g.gap))
  const [low, high] = [Math.min(0, ...all), Math.max(0, ...all)]
  const pad = Math.max(1, (high - low) * 0.06)
  const [y0, y1] = [low - pad, high + pad]
  const sx = (s: number) => (s - r.from) / (r.to - r.from)
  const sy = (gap: number) => (y1 - gap) / (y1 - y0)
  const shown = pointed ?? t
  const at = (v: Judged) => v.gaps.findLast((g) => g.at_s <= shown)
  const lap = drawn.map(at).find((g) => g)?.lap
  const under = (e: PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect()
    return box.width ? r.from + Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * (r.to - r.from) : null
  }
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span className="w-24 text-fg-3">{lap === undefined ? 'Au départ' : `Tour ${Math.max(1, lap - r.shift)}`}</span>
        {drawn.map((v, i) => (
          <span key={v.id} className="flex items-center gap-2">
            <i aria-hidden className="h-0.5 w-4 rounded-full" style={{ backgroundColor: COLORS[i] }} />
            <span className="text-fg-2">P{v.place} {v.driver}</span>
            <span className="min-w-32 font-mono">{away(at(v)?.gap)}</span>
          </span>
        ))}
        {r.record.cautions.length > 0 && <span className="flex items-center gap-2 text-fg-3"><i aria-hidden className="h-3 w-4 rounded-sm bg-flag/20" />Neutralisation</span>}
      </div>
      <div data-testid="gaps" className="relative mx-2 h-52 cursor-crosshair touch-none" onPointerMove={(e) => setPointed(under(e))} onPointerLeave={() => setPointed(null)} onClick={(e) => { const s = under(e as unknown as PointerEvent); if (s !== null) onJump(s) }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full" role="img" aria-label={`Écart avec ${drawn.map((v) => v.driver).join(', ')}, tour après tour`}>
          {r.record.cautions.map((c) => <rect key={c.from_s} x={sx(c.from_s) * W} y={0} width={(sx(c.to_s ?? r.to) - sx(c.from_s)) * W} height={H} fill={YELLOW} opacity={0.14} />)}
          {ticksOf(y0, y1, STEPS_S, 4).map((v) => <line key={v} x1={0} x2={W} y1={sy(v) * H} y2={sy(v) * H} stroke={v === 0 ? '#4f86ff' : '#1c2841'} strokeWidth={v === 0 ? 2 : 1} vectorEffect="non-scaling-stroke" />)}
          {drawn.map((v, i) => <polyline key={v.id} aria-label={v.driver} fill="none" stroke={COLORS[i]} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" points={v.gaps.map((g) => `${(sx(g.at_s) * W).toFixed(1)},${(sy(g.gap) * H).toFixed(1)}`).join(' ')} />)}
          <line x1={sx(t) * W} x2={sx(t) * W} y1={0} y2={H} stroke="#f8fafc" strokeWidth={2} vectorEffect="non-scaling-stroke" />
          {pointed !== null && <line x1={sx(pointed) * W} x2={sx(pointed) * W} y1={0} y2={H} stroke="#8492a9" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        </svg>
        {ticksOf(y0, y1, STEPS_S, 4).map((v) => (
          <span key={v} className="pointer-events-none absolute left-0 -translate-y-full pl-1 font-mono text-[11px] text-fg-3" style={{ top: `${sy(v) * 100}%` }}>{v === 0 ? 'nous' : `${Math.abs(v) < 60 ? `${Math.abs(v)} s` : `${Math.abs(v) / 60} min`} ${v > 0 ? 'devant' : 'derrière'}`}</span>
        ))}
      </div>
      <div aria-hidden className="relative mx-2 h-4 font-mono text-[11px] text-fg-3">
        {ticksOf(0, r.to - r.from, STEPS_T, 10).map((s) => <span key={s} className={`absolute ${s ? '-translate-x-1/2' : ''}`} style={{ left: `${(s / (r.to - r.from)) * 100}%` }}>{shortClock(s)}</span>)}
      </div>
    </div>
  )
}
