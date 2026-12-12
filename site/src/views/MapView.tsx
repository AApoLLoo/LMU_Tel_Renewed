// Circuit map: outline from the last recorded lap (or traced live), cars from the field (2 Hz).
import { useEffect, useState } from 'react'
import { CLASS_COLOR, classKey } from '../classes'
import { useDashboard } from '../dashboard/context'
import { useLive } from '../live/useLive'
import type { FieldVehicle } from '../protocol'
import { Card } from '../ui/Card'
import { bounds, project, traceAppend, type Point } from './map/track'

const SIZE = 1000
const PLAYER_COLOR = '#22d3ee'

const position = (v: FieldVehicle): Point | null => (v.x !== null && v.z !== null ? { x: v.x, z: v.z } : null)

export default function MapView() {
  const { store, loadTrack } = useDashboard()
  const field = useLive(store, (s) => s.field)
  const sessionId = useLive(store, (s) => s.session?.session_id ?? null)
  const [outline, setOutline] = useState<{ session: string; points: Point[] | null } | null>(null)
  const [trace, setTrace] = useState<Point[]>([])
  const [selected, setSelected] = useState<Set<number>>(new Set())

  useEffect(() => {
    if (!sessionId || !loadTrack) return
    let current = true
    loadTrack(sessionId)
      .then((points) => current && setOutline({ session: sessionId, points }))
      .catch(() => current && setOutline({ session: sessionId, points: null }))
    return () => {
      current = false
    }
  }, [sessionId, loadTrack])

  // Live trace from our car, for when no lap with positions is recorded yet.
  useEffect(() => {
    let last = store.getState().field
    return store.subscribe(() => {
      const f = store.getState().field
      if (f === last) return
      last = f
      const p = f?.vehicles.find((v) => v.is_player)
      const at = p && position(p)
      if (at) setTrace((t) => traceAppend(t, at))
    })
  }, [store])

  if (!field) return <Card title="Carte"><p className="text-sm text-slate-300">en attente des positions des voitures.</p></Card>

  const loaded = outline?.session === sessionId ? outline.points : null
  const path = loaded ?? trace
  const cars = field.vehicles.map((v) => ({ v, at: position(v) })).filter((c): c is { v: FieldVehicle; at: Point } => c.at !== null)
  const all = [...path, ...cars.map((c) => c.at)]
  if (!all.length) return <Card title="Carte"><p className="text-sm text-slate-300">en attente des positions des voitures.</p></Card>
  const b = bounds(all)
  const toSvg = (p: Point) => project(p, b, SIZE)
  const d = path.length > 1 ? path.map((p, i) => { const q = toSvg(p); return `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}` }).join(' ') + (loaded ? ' Z' : '') : ''
  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  // Our car last, so it is drawn on top.
  const ordered = [...cars].sort((a, c) => Number(a.v.is_player) - Number(c.v.is_player))

  return (
    <Card>
      {!loaded && <p className="mb-2 text-sm text-slate-300">tracé en cours : aucun tour enregistré avec positions, le circuit se dessine pendant que ta voiture roule.</p>}
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="mx-auto aspect-square w-full max-w-3xl" role="img" aria-label="Carte du circuit">
        <path data-testid="track" d={d} fill="none" stroke="#475569" strokeWidth={10} strokeLinejoin="round" strokeLinecap="round" />
        {ordered.map(({ v, at }) => {
          const q = toSvg(at)
          const labelled = v.is_player || selected.has(v.id)
          return (
            <g key={v.id} role="button" aria-label={v.driver} onClick={() => toggle(v.id)} className="cursor-pointer">
              <circle cx={q.x} cy={q.y} r={v.is_player ? 18 : 11} fill={v.is_player ? PLAYER_COLOR : CLASS_COLOR[classKey(v.class)]} stroke={v.is_player ? '#fff' : '#0f172a'} strokeWidth={v.is_player ? 4 : 2} />
              {labelled && (
                <text x={q.x + 22} y={q.y + 8} fontSize={26} fontWeight={700} fill="#f8fafc" stroke="#020617" strokeWidth={5} paintOrder="stroke">
                  {v.driver}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      <p className="mt-2 text-xs text-slate-400">Ta voiture en cyan ; touche une voiture pour afficher ou masquer son nom.</p>
    </Card>
  )
}
