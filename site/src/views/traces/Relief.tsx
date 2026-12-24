// The lap in relief: the circuit seen from above, a ribbon as high as the speed, red where the lap loses time on the
// reference and green where it gains. Drawn on a 2D canvas; dragging or the arrow keys turn it.
import { useEffect, useMemo, useRef, useState } from 'react'
import { advance, type Aligned, type Corner } from '../../engine/traces'
import { bounds } from '../map/track'

const LEVEL = [62, 78, 104]
const LOSS = [248, 113, 113]
const GAIN = [52, 211, 153]
const FG = '#f8fafc'
/** Seconds lost per metre at which the colour is full. */
const FULL_S_PER_M = 0.0015
/** The slope is read over this many points on each side, so one sample does not flicker. */
const SPREAD = 5
/** Quads drawn at most: enough for a smooth ribbon, few enough for 60 images a second on Le Mans. */
const MAX_QUADS = 600
const TURN_KEY = 0.12
const TURN_PX = 0.008

const shade = (slope: number, alpha: number) => {
  const k = Math.max(-1, Math.min(1, slope / FULL_S_PER_M))
  const to = k > 0 ? LOSS : GAIN
  return `rgba(${LEVEL.map((v, i) => Math.round(v + (to[i]! - v) * Math.abs(k))).join(',')},${alpha})`
}

type At = [x: number, y: number, depth: number]

function draw(canvas: HTMLCanvasElement, w: number, h: number, a: Aligned, corners: Corner[], cursor: number, turn: number) {
  const g = canvas.getContext('2d')
  if (!g || w === 0) return
  const dpr = window.devicePixelRatio || 1
  canvas.width = w * dpr
  canvas.height = h * dpr
  g.scale(dpr, dpr)

  const b = bounds(a.refXZ)
  const size = Math.max(1, b.maxX - b.minX, b.maxZ - b.minZ)
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  const scale = Math.min(w / 125, h / 78)
  // The circuit fits a square of 100, turned about its centre, tilted, with a little perspective.
  const at = (px: number, pz: number, up: number): At => {
    const x = ((px - (b.minX + b.maxX) / 2) / size) * 100
    const y = (((b.minZ + b.maxZ) / 2 - pz) / size) * 100
    const rx = x * cos - y * sin
    const ry = x * sin + y * cos
    const p = 1 / (1 - ry / 260)
    return [w / 2 + rx * scale * p, h * 0.58 + ry * scale * 0.52 * p - up * p, ry]
  }
  const n = a.d.length
  const slowest = Math.min(...a.ref.speed, ...a.lap.speed)
  const fastest = Math.max(...a.ref.speed, ...a.lap.speed)
  const up = (v: number) => h * 0.02 + ((v - slowest) / Math.max(1, fastest - slowest)) * h * 0.17
  const on = (i: number, height = 0) => at(a.refXZ[i]!.x, a.refXZ[i]!.z, height)
  const slope = (i: number) => {
    const from = Math.max(0, i - SPREAD)
    const to = Math.min(n - 1, i + SPREAD)
    return (a.delta[to]! - a.delta[from]!) / Math.max(1, a.d[to]! - a.d[from]!)
  }

  const step = Math.max(1, Math.ceil(n / MAX_QUADS))
  const quads: { i: number; j: number; depth: number }[] = []
  for (let i = 0; i < n - 1; i += step) {
    const j = Math.min(n - 1, i + step)
    quads.push({ i, j, depth: on(i)[2] + on(j)[2] })
  }
  // The far side first, so the near side covers it.
  quads.sort((p, q) => p.depth - q.depth)
  g.lineCap = 'round'
  for (const { i, j } of quads) {
    const p = on(i)
    const q = on(j)
    const topP = on(i, up(a.lap.speed[i]!))
    const topQ = on(j, up(a.lap.speed[j]!))
    const s = slope(i)
    const fill = g.createLinearGradient(0, Math.min(topP[1], topQ[1]), 0, Math.max(p[1], q[1]) + 1)
    fill.addColorStop(0, shade(s, 0.6))
    fill.addColorStop(1, shade(s, 0.06))
    g.fillStyle = fill
    g.beginPath()
    g.moveTo(p[0], p[1])
    g.lineTo(q[0], q[1])
    g.lineTo(topQ[0], topQ[1])
    g.lineTo(topP[0], topP[1])
    g.fill()
    const refP = on(i, up(a.ref.speed[i]!))
    const refQ = on(j, up(a.ref.speed[j]!))
    g.strokeStyle = 'rgba(185,196,214,.35)'
    g.lineWidth = 1
    g.beginPath()
    g.moveTo(refP[0], refP[1])
    g.lineTo(refQ[0], refQ[1])
    g.stroke()
    g.strokeStyle = shade(s, 1)
    g.lineWidth = 2.5
    g.beginPath()
    g.moveTo(topP[0], topP[1])
    g.lineTo(topQ[0], topQ[1])
    g.stroke()
  }

  g.font = '500 14px "Chakra Petch", sans-serif'
  g.textAlign = 'center'
  g.fillStyle = '#b9c4d6'
  for (const c of corners) {
    const i = a.d.indexOf(c.apex)
    const p = on(i, up(Math.max(a.lap.speed[i]!, a.ref.speed[i]!)))
    g.fillText(`V${c.n}`, p[0], p[1] - 14)
  }

  const marker = (i: number, speed: number[]) => {
    const k = Math.min(n - 1, Math.max(0, Math.round(i)))
    const foot = on(k)
    const head = on(k, up(speed[k]!))
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(foot[0], foot[1])
    g.lineTo(head[0], head[1])
    g.stroke()
    g.beginPath()
    g.arc(head[0], head[1], 6, 0, 2 * Math.PI)
  }
  // Where the reference was at the same moment of its own lap.
  const k = Math.min(n - 1, Math.round(cursor))
  const refTime = a.time.map((t, i) => t - a.delta[i]!)
  g.strokeStyle = '#8492a9'
  marker(advance(refTime, 0, a.time[k]! - refTime[0]!), a.ref.speed)
  g.fillStyle = '#0a101d'
  g.fill()
  g.stroke()
  g.strokeStyle = FG
  g.fillStyle = FG
  marker(k, a.lap.speed)
  g.fill()
}

export function Relief({ a, corners, cursor }: { a: Aligned; corners: Corner[]; cursor: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [turn, setTurn] = useState(-0.5)

  useEffect(() => {
    const el = canvas.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const o = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    o.observe(el)
    // The corner numbers are drawn, so they need the font to be there.
    void document.fonts?.ready.then(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    return () => o.disconnect()
  }, [])

  useEffect(() => {
    if (canvas.current && size.w > 0) draw(canvas.current, size.w, size.h, a, corners, cursor, turn)
  }, [a, corners, cursor, turn, size])

  return useMemo(() => (
    <canvas ref={canvas} role="img" tabIndex={0}
      aria-label="Le tour en relief : la hauteur est la vitesse, la couleur le temps perdu ou gagné. Flèches gauche et droite pour tourner."
      className="absolute inset-0 size-full cursor-grab touch-pan-y rounded-[14px] active:cursor-grabbing"
      onPointerDown={(e) => e.currentTarget.setPointerCapture?.(e.pointerId)}
      onPointerMove={(e) => { if (e.buttons) setTurn((t) => t - e.movementX * TURN_PX) }}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowLeft' ? TURN_KEY : e.key === 'ArrowRight' ? -TURN_KEY : 0
        if (!by) return
        e.preventDefault()
        setTurn((t) => t + by)
      }} />
  ), [])
}
