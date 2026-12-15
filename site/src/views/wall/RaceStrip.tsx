// The whole race on one line: the sky, one block per stint in its driver's colour, cautions, rain, now, the stop window,
// the class rivals' likely stops and where the driver in the car reaches his maximum drive time.
import { useState } from 'react'
import { rainWindows, raceStartTod, skyBands, type SkyKind } from '../../engine/sky'
import { lastPossibleLap } from '../../engine/stopWindow'
import { tyreChange } from '../../engine/pitStop'
import { carClass } from '../../classes'
import { trackTime } from '../../format'
import type { WallData } from './useWall'

const SKY: Record<SkyKind, string> = { day: '#1c2536', dusk: '#3a2a35', night: '#0b0d14', dawn: '#2f2a3a' }
const RAIN = 'repeating-linear-gradient(135deg, rgba(143,176,255,0.55) 0 2px, transparent 2px 6px)'
const clamp = (f: number) => Math.min(1, Math.max(0, f))
const pct = (f: number) => `${clamp(f) * 100}%`
/** Width of [from, to] once both ends are kept on the axis. */
const width = (from: number, to: number) => pct(clamp(to) - clamp(from))

export function RaceStrip({ wall, selected, onSelect }: { wall: WallData; selected: number | null; onSelect: (stintId: number) => void }) {
  const [hover, setHover] = useState<number | null>(null)
  const { state, data, input, history, span } = wall
  const session = state.field!.session
  const elapsed = session.elapsed_s ?? 0
  const lap = input.currentLap
  const end = session.end_s && session.end_s > 0 ? session.end_s : null
  const scale = state.env?.time_scale || 1
  const lapTime = data.activeLapTime
  // Race seconds at a lap boundary: past laps at the pace actually run, future ones at today's lap time.
  const lapToS = (l: number) => (l <= lap ? (lap > 0 ? (elapsed * l) / lap : 0) : elapsed + (l - lap) * lapTime)
  const maxLaps = session.max_laps || data.totalLaps || 1
  const sToLap = (t: number) => (elapsed > 0 ? (t * lap) / elapsed : 0)
  const fromS = (t: number) => (end ? t / end : sToLap(t) / maxLaps)
  const fromLap = (l: number) => (end ? lapToS(l) / end : l / maxLaps)

  const startTod = session.time_of_day_s == null ? null : raceStartTod(session.time_of_day_s, elapsed, scale)
  const sky = end && startTod !== null ? skyBands({ startTodS: startTod, durationS: end, timeScale: scale }) : null
  const todAt = (f: number) => (startTod === null || !end ? null : trackTime(startTod + f * end * scale))
  const rain = rainWindows(state.env?.forecast?.race ?? [])
  const last = lastPossibleLap({ currentLap: lap, fuelL: state.car?.fuel_l ?? null, fuelPerLap: data.activeFuelCons, veFraction: state.car?.ve_fraction ?? null, vePerLapPct: data.activeVECons })
  const now = fromS(elapsed)
  const rivalStops = wall.lap.rivals.filter((r) => r.stop && r.stop.lap > lap)
  const driving = wall.drive.find((d) => d.isActive && d.toMax !== null)
  const driveEnd = driving ? fromS(elapsed + driving.toMax!) : null

  // Hours on the axis: every 2 h of track time, aligned on even hours; laps every 10 % without an end time.
  const ticks: { at: number; label: string }[] = []
  if (end && startTod !== null) {
    const span = end * scale
    const step = 7200 * Math.max(1, Math.ceil(span / 7200 / 12))
    for (let t = Math.ceil(startTod / step) * step - startTod; t <= span; t += step) ticks.push({ at: t / span, label: trackTime(startTod + t) })
  } else {
    for (let k = 1; k < 10; k++) ticks.push({ at: k / 10, label: `Tour ${Math.round((maxLaps * k) / 10)}` })
  }

  const drivers = [...new Map(data.stints.map((s) => [s.driverId, s.driver.color])).entries()]
  const gradient = sky && `linear-gradient(to right, ${sky.map((b) => `${SKY[b.kind]} ${pct((b.from + b.to) / 2)}`).join(', ')})`
  const hovered = data.stints.find((s) => s.id === hover)
  const hs = hovered && span(hovered)

  return (
    <section className="fbt-panel rounded-xl p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">La course</h2>
        <span className="flex flex-wrap items-center gap-3 text-xs text-fg-3">
          {drivers.map(([user, color]) => <span key={user}><span className="mr-1 inline-block size-2 rounded-sm" style={{ backgroundColor: color }} />{user}</span>)}
          <span><span className="mr-1 inline-block size-2 rounded-sm bg-flag" />neutralisation</span>
          <span><span className="mr-1 inline-block size-2 rounded-sm" style={{ background: RAIN }} />pluie prévue</span>
          {rivalStops.length > 0 && <span><span className="mr-1 inline-block size-2 rounded-full border border-fg-1 bg-fg-1" />arrêt probable d’un rival (creux : peu sûr)</span>}
          {driving && <span><span className="mr-1 inline-block h-2 border-l-2 border-dashed border-neg" />fin de conduite de {driving.user}</span>}
        </span>
      </div>
      <div className="relative h-24 overflow-visible rounded-lg bg-ink-raised" style={gradient ? { background: gradient } : undefined}>
        {sky?.filter((b) => b.kind === 'dusk' || b.kind === 'dawn').map((b) => (
          <span key={`${b.kind}${b.from}`} className="absolute top-1 font-mono text-[11px] text-fg-3" style={{ left: pct(b.from) }}>
            {b.kind === 'dusk' ? 'coucher' : 'lever'} {todAt(b.from)}
          </span>
        ))}
        {history.cautions.map((c) => (
          <i key={c.from} className="absolute top-5 h-1.5 bg-flag" style={{ left: pct(fromS(c.from)), width: width(fromS(c.from), fromS(c.to ?? elapsed)) }} />
        ))}
        {rain.map((r) => <i key={r.from} data-testid="rain" className="absolute top-5 h-1.5" style={{ left: pct(r.from), width: width(r.from, r.to), background: RAIN }} />)}
        <div className="absolute inset-x-0 top-8 h-8">
          {data.stints.map((s) => {
            const { from: a, to: b } = span(s)
            const from = fromLap(a)
            const to = fromLap(b)
            // shortcut: about 1500 px of strip and 7 px per character; measure the block if names get clipped
            const wide = to - from > s.driverId.length * 0.005
            return (
              <button key={s.id} type="button" aria-label={`Relais ${s.id + 1} · ${s.driverId}`}
                onClick={() => onSelect(s.id)} onMouseEnter={() => setHover(s.id)} onMouseLeave={() => setHover(null)}
                className={`absolute inset-y-0 overflow-hidden rounded-sm border-r border-ink-deep/60 px-1 text-left text-[11px] text-ink-deep ${s.isDone ? 'opacity-40' : ''} ${s.id === selected ? 'z-10 outline outline-2 outline-white' : s.isCurrent ? 'outline outline-1 outline-fg-1' : ''}`}
                style={{ left: pct(from), width: width(from, to), backgroundColor: s.driver.color }}>
                {wide ? s.driverId : s.driverId.charAt(0).toUpperCase()}
              </button>
            )
          })}
        </div>
        {last !== null && (
          <span className="absolute top-[68px] h-1.5 border-x border-b border-fg-2" style={{ left: pct(now), width: width(now, fromLap(last)) }} title={`Dernier tour possible : ${last}`} />
        )}
        {rivalStops.map((r) => {
          const label = `${r.v.driver || r.v.vehicle} · arrêt probable tour ${r.stop!.lap} · confiance ${r.stop!.confidence === 'high' ? 'haute' : r.stop!.confidence === 'medium' ? 'moyenne' : 'basse'}`
          const color = carClass(r.v.class).color
          return (
            <i key={r.v.id} data-testid="rival-stop" aria-label={label} title={label}
              className="absolute top-[80px] size-2.5 -translate-x-1/2 rounded-full border-2"
              style={{ left: pct(fromLap(r.stop!.lap)), borderColor: color, backgroundColor: r.stop!.confidence === 'high' ? color : 'transparent' }} />
          )
        })}
        {driveEnd !== null && driveEnd < 1 && (
          <i className="absolute top-7 h-10 border-l-2 border-dashed border-neg" style={{ left: pct(driveEnd) }}
            title={`Fin du temps de conduite de ${driving!.user}`} aria-label={`Fin du temps de conduite de ${driving!.user}`} />
        )}
        <i className="absolute inset-y-0 w-px bg-fg-1" style={{ left: pct(now) }} aria-hidden />
        {hovered && (
          <div role="tooltip" className="absolute bottom-full z-20 mb-2 rounded-lg border border-line bg-ink-raised px-3 py-2 text-xs" style={{ left: pct(fromLap(hs!.from)) }}>
            <div className="font-medium">Relais {hovered.id + 1} · {hovered.driverId}</div>
            <div className="font-mono text-fg-2">
              {end && todAt(fromLap(hs!.from)) ? `${todAt(fromLap(hs!.from))} → ${todAt(fromLap(hs!.to))} · ` : ''}tours {hs!.from + 1}–{hs!.to}
            </div>
            {!hovered.isDone && <div className="text-fg-2">{hovered.fuel} · {tyreChange(hovered.tyres) === 0 ? 'pneus gardés' : `${tyreChange(hovered.tyres)} pneus`}</div>}
            {rain.some((r) => r.from < fromLap(hs!.to) && r.to > fromLap(hs!.from)) && <div className="text-rain">Pluie probable</div>}
          </div>
        )}
      </div>
      <div className="relative mt-1 h-4 font-mono text-xs text-fg-3">
        {ticks.map((t) => <span key={t.label + t.at} className="absolute -translate-x-1/2" style={{ left: pct(t.at) }}>{t.label}</span>)}
      </div>
    </section>
  )
}
