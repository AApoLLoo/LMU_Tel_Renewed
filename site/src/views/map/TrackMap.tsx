// Circuit map: the game's own outline once the bridge has sent it, else positions along the lap, of a recorded lap and of every car on track (2 Hz).
import { useEffect, useState } from 'react'
import { carClass, raceClasses } from '../../classes'
import { useDashboard } from '../../dashboard/context'
import { CAUTION_PHASE } from '../../live/history'
import { useLive } from '../../live/useLive'
import type { Field, FieldVehicle } from '../../protocol'
import { bounds, lengths, outlineAdd, outlineRuns, project, sectorRuns, shareAlong, type Circuit, type Outline, type Point, type TrackPoint } from './track'

const SIZE = 1000
const PLAYER_COLOR = '#ffffff'
/** Room around the circuit, for the cars and their names. */
const MARGIN = 50
/** Length of the trail behind a car, as a share of the lap. */
const TRAIL = 0.022
/** The bridge sends the circuit shortly after the session starts: asked again until it is there. */
const TRACK_RETRY_MS = 5000
/** The sectors come once a car has crossed their lines. */
const SECTORS_RETRY_MS = 30_000
const YELLOW = '#fbbf24'
const SECTOR_COLORS = ['#4a6fb5', '#35958f', '#8f6cc2']
type Extras = Pick<Circuit, 'pit' | 'sectors'>
const NO_EXTRAS: Extras = { pit: [], sectors: null }

const position = (v: FieldVehicle): Point | null => (v.x !== null && v.z !== null ? { x: v.x, z: v.z } : null)
/** Cars on the racing line: not in the pit lane or the garage, with a position and a distance along the lap. */
const onTrack = (f: Field): TrackPoint[] =>
  f.vehicles.flatMap((v) => (!v.in_pits && !v.in_garage && v.x !== null && v.z !== null && v.lap_distance_m !== null ? [{ x: v.x, z: v.z, d: v.lap_distance_m }] : []))

const Waiting = () => <p className="m-auto p-6 text-sm text-fg-2">En attente des positions des voitures.</p>

/** `compact`: a screen among others, without the legend. `everyMs`: how often positions come, for cars to slide from one to the next. */
export function TrackMap({ compact = false, everyMs = 500 }: { compact?: boolean; everyMs?: number }) {
  const { store, loadTrack } = useDashboard()
  const field = useLive(store, (s) => s.field)
  const sessionId = useLive(store, (s) => s.session?.session_id ?? null)
  const [known, setKnown] = useState<{ session: string | null; outline: Outline }>({ session: null, outline: new Map() })
  const [extras, setExtras] = useState<Extras & { session: string | null }>({ session: null, ...NO_EXTRAS })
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
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      const circuit = await loadTrack(sessionId).catch(() => null) // the cars on track still draw it
      if (!current) return
      if (circuit) {
        add(sessionId, circuit.points)
        setExtras({ session: sessionId, pit: circuit.pit, sectors: circuit.sectors })
      }
      if (!circuit?.sectors) timer = setTimeout(load, circuit ? SECTORS_RETRY_MS : TRACK_RETRY_MS)
    }
    void load()
    return () => {
      current = false
      clearTimeout(timer)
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

  const outline = known.session === sessionId ? known.outline : new Map<number, Point>()
  const { pit, sectors } = extras.session === sessionId ? extras : NO_EXTRAS
  const trackLength = field?.session.track_length_m ?? null
  const vehicles = field?.vehicles ?? []
  const { runs, closed } = outlineRuns(outline, trackLength)
  const path = runs.flat()
  const cum = closed ? lengths(path) : []
  const share = trackLength ? Math.min(100, Math.round((outline.size * 1000) / trackLength)) : null
  const cars = vehicles.map((v) => ({ v, at: position(v) })).filter((c): c is { v: FieldVehicle; at: Point } => c.at !== null)
  const all = [...path, ...pit, ...cars.map((c) => c.at)]
  if (!all.length) return <Waiting />
  const b = bounds(all)
  const toSvg = (p: Point) => project(p, b, SIZE)
  const line = (points: Point[]) => points.map((p, i) => { const q = toSvg(p); return `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}` }).join(' ')
  const d = runs.map(line).join(' ') + (closed ? ' Z' : '')
  const caution = field?.session.game_phase === CAUTION_PHASE
  const middle = toSvg({ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 })
  // Before any car runs, the lap length is unknown: the outline the server sends is whole.
  const parts = sectors && path.length ? sectorRuns(outline, sectors).filter((r) => r.length > 1) : []
  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  // Our car last, so it is drawn on top.
  const classes = raceClasses(vehicles.filter((v) => !v.is_player))
  const ordered = [...cars].sort((a, c) => Number(a.v.is_player) - Number(c.v.is_player))

  const lo = toSvg({ x: b.minX, z: b.maxZ })
  const hi = toSvg({ x: b.maxX, z: b.minZ })
  const box = { x: lo.x - MARGIN, y: lo.y - MARGIN, w: hi.x - lo.x + 2 * MARGIN, h: hi.y - lo.y + 2 * MARGIN }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {field && !closed && <p className="text-sm text-fg-2">Le circuit se dessine dès que des voitures roulent{share !== null ? ` (${share} % connu)` : ''}.</p>}
      <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} className={`min-h-0 w-full flex-1 ${compact ? 'basis-40' : 'basis-80'}`} role="group" aria-label="Carte du circuit">
        {pit.length > 1 && <path data-testid="pit-lane" d={line(pit)} fill="none" stroke="#7c8aa5" strokeWidth={7} strokeLinejoin="round" strokeLinecap="round" />}
        <path key={`edge${closed}`} d={d} pathLength={1} className={closed ? 'track-draw' : undefined} fill="none" stroke={caution ? YELLOW : '#33466a'} style={{ transition: 'stroke 500ms ease-out' }} strokeWidth={24} strokeLinejoin="round" strokeLinecap="round" />
        {parts.map((r, i) => (
          <path key={i} data-testid={`sector-${i + 1}`} d={line(r)} fill="none" stroke={caution || (field?.session.sector_flags[i] ?? 0) > 0 ? YELLOW : SECTOR_COLORS[i]} style={{ transition: 'stroke 500ms ease-out' }} strokeWidth={24} strokeLinejoin="round" />
        ))}
        <path key={`road${closed}`} data-testid="track" d={d} pathLength={1} className={closed ? 'track-draw' : undefined} fill="none" stroke="#141d30" strokeWidth={17} strokeLinejoin="round" strokeLinecap="round" />
        {parts.map((r, i) => {
          // A bar across the road where the sector starts, its name outside the circuit, half way through.
          const [a, z] = [toSvg(r[0]!), toSvg(r[1]!)]
          const len = Math.hypot(z.x - a.x, z.y - a.y) || 1
          const [nx, ny] = [(-(z.y - a.y) / len) * 20, ((z.x - a.x) / len) * 20]
          const half = toSvg(r[Math.floor(r.length / 2)]!)
          const away = Math.hypot(half.x - middle.x, half.y - middle.y) || 1
          return (
            <g key={i}>
              <line x1={a.x - nx} y1={a.y - ny} x2={a.x + nx} y2={a.y + ny} stroke="#f8fafc" strokeWidth={i === 0 ? 7 : 4} />
              <text x={half.x + ((half.x - middle.x) / away) * 34} y={half.y + ((half.y - middle.y) / away) * 34 + 8} textAnchor="middle" fontSize={24} fontWeight={600} fill={SECTOR_COLORS[i]} stroke="#0a101d" strokeWidth={6} paintOrder="stroke">S{i + 1}</text>
            </g>
          )
        })}
        {closed && trackLength && ordered.map(({ v, at }) => {
          if (v.in_pits || v.in_garage || v.lap_distance_m === null) return null
          const lap = shareAlong(path, cum, at, v.lap_distance_m / trackLength)
          return (
            // One dash of the circuit's own line, sliding along it. A new path each half lap: at the line the dash would otherwise run the lap backwards.
            <path key={`trail${v.id}${lap < 0.5 ? 'a' : 'b'}`} data-testid="trail" d={d} pathLength={1} fill="none" stroke={v.is_player ? '#4f86ff' : carClass(v.class).color} strokeOpacity={0.55} strokeWidth={8}
              strokeDasharray={`${TRAIL} ${1 - TRAIL}`} style={{ strokeDashoffset: TRAIL - lap, transition: `stroke-dashoffset ${everyMs}ms linear` }} />
          )
        })}
        {ordered.map(({ v, at }) => {
          const q = toSvg(at)
          const labelled = v.is_player || selected.has(v.id)
          const color = v.is_player ? PLAYER_COLOR : carClass(v.class).color
          const pit = v.in_pits || v.in_garage
          // Names near the right edge go on the left of the dot, so they are not cut off.
          const left = q.x > box.x + box.w * 0.7
          return (
            <g key={v.id} role="button" tabIndex={0} aria-label={pit ? `${v.driver} (aux stands)` : v.driver} aria-pressed={selected.has(v.id)}
              onClick={() => toggle(v.id)} onKeyDown={(e) => { if (e.key === 'Enter') toggle(v.id) }}
              className="cursor-pointer transition-transform ease-linear" style={{ transitionDuration: `${everyMs}ms`, transform: `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px)` }}>
              <circle r={v.is_player ? 15 : 10} fill={pit ? 'none' : color} stroke={pit ? color : v.is_player ? '#4f86ff' : '#04070f'} strokeWidth={v.is_player ? 6 : pit ? 4 : 2} />
              {labelled && (
                <text x={left ? -26 : 26} y={8} textAnchor={left ? 'end' : 'start'} fontSize={24} fontWeight={600} fill="#f8fafc" stroke="#0a101d" strokeWidth={6} paintOrder="stroke">
                  {v.driver}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      {!compact && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-3">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full border-2 border-us bg-white" />Nous</span>
        {classes.map((c) => (
          <span key={c.id} className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: c.color }} />{c.label}</span>
        ))}
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full border-2 border-fg-3" />Aux stands</span>
        {pit.length > 1 && <span className="flex items-center gap-1.5"><span className="h-1 w-4 rounded-full bg-[#7c8aa5]" />Voie des stands</span>}
        <span>Un clic sur une voiture affiche son nom</span>
      </div>}
    </div>
  )
}
