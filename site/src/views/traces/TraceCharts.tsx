// The two laps drawn along the lap: the cumulated gap, then speed, pedals, gear and steering, with one cursor for all,
// and the circuit coloured where the lap loses and gains.
import { useState, type MouseEvent } from 'react'
import type { Aligned, Corner } from '../../engine/traces'
import { bounds, project } from '../map/track'

const W = 1000
const LAP = '#8fb0ff'
const REF = '#94a3b8'
const LOSS = '#f87171'
const GAIN = '#34d399'
/** Seconds per metre below which a stretch reads as level on the map. */
const LEVEL_S_PER_M = 0.0004
const MAP_SIZE = 280

interface Line { label: string; values: number[]; color: string; dashed?: boolean }

function Chart({ title, lines, height, min, max, a, hover, onHover, corners, zero }: {
  title: string; lines: Line[]; height: number; min: number; max: number; a: Aligned
  hover: number | null; onHover: (i: number | null) => void; corners?: Corner[]; zero?: boolean
}) {
  const n = a.d.length
  const x = (i: number) => (i / Math.max(1, n - 1)) * W
  const y = (v: number) => (max === min ? height / 2 : height - 2 - ((v - min) / (max - min)) * (height - 4))
  const move = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    onHover(r.width > 0 ? Math.min(n - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))) : null)
  }
  return (
    <div>
      <div className="text-xs text-fg-3">{title}</div>
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }} onMouseMove={move} onMouseLeave={() => onHover(null)}>
        {zero && <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="#475569" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        {corners?.map((c) => {
          const i = a.d.indexOf(c.apex)
          return <line key={c.n} x1={x(i)} x2={x(i)} y1={0} y2={height} stroke="#334155" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        })}
        {lines.map((l) => (
          <polyline key={l.label} aria-label={l.label} fill="none" stroke={l.color} strokeWidth={1.5} strokeDasharray={l.dashed ? '4 3' : undefined}
            vectorEffect="non-scaling-stroke" points={l.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} />
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={height} stroke="#e2e8f0" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  )
}

/** The circuit from the reference's positions, each stretch red where the lap loses time and green where it gains. */
function GapMap({ a, corners }: { a: Aligned; corners: Corner[] }) {
  const b = bounds(a.refXZ)
  const p = a.refXZ.map((q) => project(q, b, MAP_SIZE))
  const step = a.d[1]! - a.d[0]!
  return (
    <svg viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`} aria-label="Circuit, pertes et gains" className="w-full max-w-[280px]">
      {p.slice(1).map((q, i) => {
        const slope = (a.delta[i + 1]! - a.delta[i]!) / step
        const color = slope > LEVEL_S_PER_M ? LOSS : slope < -LEVEL_S_PER_M ? GAIN : '#475569'
        return <line key={i} x1={p[i]!.x} y1={p[i]!.y} x2={q.x} y2={q.y} stroke={color} strokeWidth={4} strokeLinecap="round" />
      })}
      {corners.map((c) => {
        const at = p[a.d.indexOf(c.apex)]
        return at && <text key={c.n} x={at.x + 6} y={at.y - 6} className="fill-slate-200 font-mono text-[11px]">V{c.n}</text>
      })}
    </svg>
  )
}

const pct = (v: number) => `${Math.round(v * 100)} %`

export function TraceCharts({ a, corners }: { a: Aligned; corners: Corner[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const span = Math.max(0.05, ...a.delta.map(Math.abs))
  const speeds = [...a.ref.speed, ...a.lap.speed]
  const common = { a, hover, onHover: setHover, corners }
  const h = hover
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <Chart title="Écart cumulé (au-dessus : le tour perd du temps)" height={240} min={-span} max={span} zero {...common}
          lines={[{ label: 'Écart cumulé', values: a.delta, color: LAP }]} />
        <GapMap a={a} corners={corners} />
      </div>
      <p data-testid="trace-readout" className="min-h-5 font-mono text-xs text-fg-2">
        {h === null ? 'Survoler les courbes pour lire les deux tours au même point'
          : `${Math.round(a.d[h]!)} m · écart ${a.delta[h]! >= 0 ? '+' : '−'}${Math.abs(a.delta[h]!).toFixed(2)} s · vitesse ${Math.round(a.lap.speed[h]!)} / ${Math.round(a.ref.speed[h]!)} km/h · gaz ${pct(a.lap.throttle[h]!)} / ${pct(a.ref.throttle[h]!)} · frein ${pct(a.lap.brake[h]!)} / ${pct(a.ref.brake[h]!)} · rapport ${a.lap.gear[h]} / ${a.ref.gear[h]}`}
      </p>
      <Chart title="Vitesse (km/h)" height={140} min={Math.min(...speeds)} max={Math.max(...speeds)} {...common}
        lines={[{ label: 'Vitesse, référence', values: a.ref.speed, color: REF, dashed: true }, { label: 'Vitesse, tour comparé', values: a.lap.speed, color: LAP }]} />
      <Chart title="Gaz (vert) et frein (rouge)" height={90} min={0} max={1} {...common}
        lines={[
          { label: 'Gaz, référence', values: a.ref.throttle, color: GAIN, dashed: true }, { label: 'Gaz, tour comparé', values: a.lap.throttle, color: GAIN },
          { label: 'Frein, référence', values: a.ref.brake, color: LOSS, dashed: true }, { label: 'Frein, tour comparé', values: a.lap.brake, color: LOSS },
        ]} />
      <Chart title="Rapport" height={60} min={0} max={Math.max(...a.ref.gear, ...a.lap.gear, 1)} {...common}
        lines={[{ label: 'Rapport, référence', values: a.ref.gear, color: REF, dashed: true }, { label: 'Rapport, tour comparé', values: a.lap.gear, color: LAP }]} />
      <Chart title="Volant" height={60} min={-1} max={1} zero {...common}
        lines={[{ label: 'Volant, référence', values: a.ref.steering, color: REF, dashed: true }, { label: 'Volant, tour comparé', values: a.lap.steering, color: LAP }]} />
      <p className="text-xs text-fg-3"><i className="mr-1 inline-block h-0.5 w-4 align-middle" style={{ backgroundColor: LAP }} />tour comparé · <i className="mr-1 inline-block h-0.5 w-4 border-t border-dashed align-middle" style={{ borderColor: REF }} />référence</p>
    </div>
  )
}
