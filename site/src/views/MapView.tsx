// Circuit map: drawn from positions along the lap, of a recorded lap and of every car on track (2 Hz), so it shows before we drive.
import { useEffect, useState } from 'react'
import { CLASS_COLOR, CLASS_LABEL, classKey, type ClassKey } from '../classes'
import { useDashboard } from '../dashboard/context'
import { useLive } from '../live/useLive'
import type { Field, FieldVehicle } from '../protocol'
import { Card } from '../ui/Card'
import { bounds, outlineAdd, outlineRuns, project, type Outline, type Point, type TrackPoint } from './map/track'

const SIZE = 1000
const PLAYER_COLOR = '#22d3ee'

const position = (v: FieldVehicle): Point | null => (v.x !== null && v.z !== null ? { x: v.x, z: v.z } : null)
/** Cars on the racing line: not in the pit lane or the garage, with a position and a distance along the lap. */
const onTrack = (f: Field): TrackPoint[] =>
  f.vehicles.flatMap((v) => (!v.in_pits && !v.in_garage && v.x !== null && v.z !== null && v.lap_distance_m !== null ? [{ x: v.x, z: v.z, d: v.lap_distance_m }] : []))
const CLASS_ORDER = Object.keys(CLASS_LABEL) as ClassKey[]

export default function MapView() {
  const { store, loadTrack } = useDashboard()
  const field = useLive(store, (s) => s.field)
  const sessionId = useLive(store, (s) => s.session?.session_id ?? null)
  const [known, setKnown] = useState<{ session: string | null; outline: Outline }>({ session: null, outline: new Map() })
  const [selected, setSelected] = useState<Set<number>>(new Set())

  // A new session starts a new circuit.
  const add = (session: string | null, points: TrackPoint[]) =>
    setKnown((k) => {
      const base = k.session === session ? k.outline : new Map()
      const outline = outlineAdd(base, points)
      return outline === k.outline ? k : { session, outline }
    })

  useEffect(() => {
    if (!sessionId || !loadTrack) return
    let current = true
    loadTrack(sessionId)
      .then((points) => current && points && add(sessionId, points))
      .catch(() => {}) // the cars on track still draw it
    return () => {
      current = false
    }
  }, [sessionId, loadTrack])

  useEffect(() => {
    let last: Field | null = null
    const take = () => {
      const s = store.getState()
      if (!s.field || s.field === last) return
      last = s.field
      add(s.session?.session_id ?? null, onTrack(s.field))
    }
    take()
    return store.subscribe(take)
  }, [store])

  if (!field) return <Card title="Carte"><p className="text-sm text-slate-300">en attente des positions des voitures.</p></Card>

  const outline = known.session === sessionId ? known.outline : new Map<number, Point>()
  const trackLength = field.session.track_length_m ?? null
  const { runs, closed } = outlineRuns(outline, trackLength)
  const path = runs.flat()
  const share = trackLength ? Math.min(100, Math.round((outline.size * 1000) / trackLength)) : null
  const cars = field.vehicles.map((v) => ({ v, at: position(v) })).filter((c): c is { v: FieldVehicle; at: Point } => c.at !== null)
  const all = [...path, ...cars.map((c) => c.at)]
  if (!all.length) return <Card title="Carte"><p className="text-sm text-slate-300">en attente des positions des voitures.</p></Card>
  const b = bounds(all)
  const toSvg = (p: Point) => project(p, b, SIZE)
  const d = runs.map((r) => r.map((p, i) => { const q = toSvg(p); return `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}` }).join(' ')).join(' ') + (closed ? ' Z' : '')
  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  // Our car last, so it is drawn on top.
  const classes = new Set(field.vehicles.filter((v) => !v.is_player).map((v) => classKey(v.class)))
  const ordered = [...cars].sort((a, c) => Number(a.v.is_player) - Number(c.v.is_player))

  return (
    <Card>
      {!closed && <p className="mb-2 text-sm text-slate-300">Le circuit se dessine dès que des voitures roulent{share !== null ? ` (${share} % connu)` : ''}.</p>}
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="mx-auto aspect-square w-full max-w-3xl" role="img" aria-label="Carte du circuit">
        <path data-testid="track" d={d} fill="none" stroke="#475569" strokeWidth={10} strokeLinejoin="round" strokeLinecap="round" />
        {ordered.map(({ v, at }) => {
          const q = toSvg(at)
          const labelled = v.is_player || selected.has(v.id)
          const color = v.is_player ? PLAYER_COLOR : CLASS_COLOR[classKey(v.class)]
          const pit = v.in_pits || v.in_garage
          // Names near the right edge go on the left of the dot, so they are not cut off.
          const left = q.x > SIZE * 0.7
          return (
            <g key={v.id} role="button" aria-label={pit ? `${v.driver} (aux stands)` : v.driver} onClick={() => toggle(v.id)} className="cursor-pointer">
              <circle cx={q.x} cy={q.y} r={v.is_player ? 18 : 11} fill={pit ? 'none' : color} stroke={pit ? color : v.is_player ? '#fff' : '#0f172a'} strokeWidth={v.is_player ? 4 : pit ? 4 : 2} />
              {labelled && (
                <text x={left ? q.x - 22 : q.x + 22} y={q.y + 8} textAnchor={left ? 'end' : 'start'} fontSize={26} fontWeight={700} fill="#f8fafc" stroke="#020617" strokeWidth={5} paintOrder="stroke">
                  {v.driver}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: PLAYER_COLOR }} />Toi</span>
        {CLASS_ORDER.filter((k) => classes.has(k)).map((k) => (
          <span key={k} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: CLASS_COLOR[k] }} />{CLASS_LABEL[k]}</span>
        ))}
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-2 border-slate-400" />aux stands</span>
        <span>· touche une voiture pour afficher son nom</span>
      </div>
    </Card>
  )
}
