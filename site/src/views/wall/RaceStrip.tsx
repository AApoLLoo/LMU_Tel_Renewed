// The race band, under the header on every tab: the whole race under its own sky, one block per stint in its driver's colour,
// cautions, rain, now, the stop window, the class rivals' likely stops and where the driver in the car reaches his maximum drive time.
import { useState } from 'react'
import { rainWindows, raceStartTod, skyBands, type SkyKind } from '../../engine/sky'
import { lastPossibleLap } from '../../engine/stopWindow'
import { tyreChange } from '../../engine/pitStop'
import { carClass } from '../../classes'
import { clock, duration, trackTime } from '../../format'
import type { WallData } from './useWall'

/** Colour of the sky overhead, and at the horizon. */
const SKY: Record<SkyKind, [string, string]> = {
  day: ['#17375f', '#3d76ad'], dusk: ['#33264f', '#b0563f'], night: ['#04070f', '#0f1a33'], dawn: ['#2b3158', '#a8705c'],
}
/** Two sets, twinkling in turn. */
const STARS = [
  'radial-gradient(circle at 12% 30%, #fff 0.7px, transparent 1.2px), radial-gradient(circle at 63% 14%, #cfe0ff 0.8px, transparent 1.3px)',
  'radial-gradient(circle at 38% 68%, #fff 0.6px, transparent 1.1px), radial-gradient(circle at 87% 52%, #cfe0ff 0.6px, transparent 1.1px)',
]
/** Hills, far then near. Each ends as it starts, so two in a row scroll without a seam. */
const HILLS = [
  { d: 'M0 34 C80 18 130 30 210 22 S350 4 430 18 S560 36 650 24 S790 8 880 20 S1120 50 1200 34 V80 H0Z', fill: '#0a1426', opacity: 0.55, loopS: 160 },
  { d: 'M0 50 C120 36 200 48 320 40 S520 26 640 42 S860 50 960 36 S1080 64 1200 50 V80 H0Z', fill: '#04070f', opacity: 1, loopS: 80 },
]
/** Day and night hold their colour from end to end; dusk and dawn are the passage between them. */
const skyGradient = (bands: { from: number; to: number; kind: SkyKind }[], level: 0 | 1) =>
  `linear-gradient(to right, ${bands.flatMap((b) => {
    const c = SKY[b.kind][level]
    return b.kind === 'dusk' || b.kind === 'dawn' ? [`${c} ${pct((b.from + b.to) / 2)}`] : [`${c} ${pct(b.from)}`, `${c} ${pct(b.to)}`]
  }).join(', ')}${bands.length === 1 && bands[0]!.kind !== 'day' && bands[0]!.kind !== 'night' ? `, ${SKY[bands[0]!.kind][level]} 100%` : ''})`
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

  const me = state.field!.vehicles.find((v) => v.is_player)
  const toStop = wall.next && Math.max(0, wall.next.startLap - lap)
  // How far through the stint to the stop, to the metre rather than by whole laps.
  const from = wall.current && span(wall.current).from
  const intoLap = me?.lap_distance_m && session.track_length_m ? me.lap_distance_m / session.track_length_m : 0
  const toStopShare = wall.next && from !== undefined && wall.next.startLap > from ? clamp((lap + intoLap - from) / (wall.next.startLap - from)) : null
  const inPitsS = history.pitSince === null ? null : elapsed - history.pitSince
  const hovered = data.stints.find((s) => s.id === hover)
  const hs = hovered && span(hovered)

  return (
    <section aria-label="La course" className={`relative h-32 shrink-0 select-none overflow-x-clip bg-ink-card ${wall.stale ? 'band-still opacity-45' : ''}`}>
      {sky && (
        <div aria-hidden className="absolute inset-0 overflow-hidden" style={{ background: skyGradient(sky, 0) }}>
          <div className="absolute inset-0" style={{ background: skyGradient(sky, 1), maskImage: 'linear-gradient(transparent 15%, black 75%)' }} />
          {sky.filter((b) => b.kind === 'night').flatMap((b) => STARS.map((stars, i) => (
            <div key={`${b.from}-${i}`} className="band-stars absolute inset-y-0" style={{ left: pct(b.from), width: width(b.from, b.to), backgroundImage: stars, backgroundSize: '160px 58px', maskImage: 'linear-gradient(to right, transparent, black 12%, black 88%, transparent)', animationDelay: `${-2 * i}s` }} />
          )))}
          {HILLS.map((h) => (
            <svg key={h.fill} className="band-hills absolute bottom-0 left-0 h-24 w-[200%]" style={{ animationDuration: `${h.loopS}s` }} viewBox="0 0 2400 80" preserveAspectRatio="none" fill={h.fill} fillOpacity={h.opacity}>
              <path d={h.d} />
              <path d={h.d} transform="translate(1200)" />
            </svg>
          ))}
        </div>
      )}
      {rain.map((r) => (
        <i key={r.from} data-testid="rain" className="band-rain absolute top-0 isolate h-[3.75rem] overflow-hidden pr-1.5 pt-8 text-right text-xs not-italic text-fg-1" style={{ left: pct(r.from), width: width(r.from, r.to) }}>pluie prévue</i>
      ))}
      {sky?.filter((b) => b.kind === 'dusk' || b.kind === 'dawn').map((b) => (
        <span key={`${b.kind}${b.from}`} className="absolute top-8 whitespace-nowrap text-xs text-fg-1" style={{ left: pct(b.from) }}>
          {b.kind === 'dusk' ? 'coucher' : 'lever'} {todAt(b.from)}
        </span>
      ))}
      {history.cautions.map((c) => (
        <i key={c.from} title="Neutralisation" className={`absolute top-[3.4rem] h-1.5 min-w-1 rounded-full bg-flag ${c.to === null ? 'band-caution' : ''}`} style={{ left: pct(fromS(c.from)), width: width(fromS(c.from), fromS(c.to ?? elapsed)) }} />
      ))}
      <div className="absolute inset-x-0 top-16 h-8">
        {data.stints.map((s) => {
          const { from: a, to: b } = span(s)
          const from = fromLap(a)
          const to = fromLap(b)
          return (
            <button key={s.id} type="button" aria-label={`Relais ${s.id + 1} · ${s.driverId}`} aria-pressed={s.id === selected}
              onClick={() => onSelect(s.id)} onMouseEnter={() => setHover(s.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(s.id)} onBlur={() => setHover(null)}
              className={`glide absolute inset-y-0 truncate rounded-md border-x border-ink-bg px-1.5 text-left text-xs font-semibold text-ink-deep ${s.isDone ? 'brightness-50' : ''} ${s.id === selected ? 'z-10 outline outline-2 outline-white' : s.isCurrent ? 'outline outline-1 outline-fg-1' : ''}`}
              style={{ left: pct(from), width: width(from, to), backgroundColor: s.driver.color }}>
              {to - from > 0.03 ? s.driverId : s.driverId.charAt(0).toUpperCase()}
            </button>
          )
        })}
      </div>
      {last !== null && (
        <span className="glide absolute top-[6.1rem] h-1.5 rounded-b border-x border-b border-fg-1" style={{ left: pct(now), width: width(now, fromLap(last)) }} title={`Dernier tour possible : ${last}`} />
      )}
      {rivalStops.map((r) => {
        const label = `${r.v.driver || r.v.vehicle} · arrêt probable tour ${r.stop!.lap} · confiance ${r.stop!.confidence === 'high' ? 'haute' : r.stop!.confidence === 'medium' ? 'moyenne' : 'basse'}`
        const color = carClass(r.v.class).color
        return (
          <i key={r.v.id} data-testid="rival-stop" role="img" aria-label={label} title={label}
            className="glide absolute top-[6.1rem] size-2.5 -translate-x-1/2 rounded-full border-2"
            style={{ left: pct(fromLap(r.stop!.lap)), borderColor: color, backgroundColor: r.stop!.confidence === 'high' ? color : 'transparent' }} />
        )
      })}
      {driveEnd !== null && driveEnd < 1 && (
        <i className="glide absolute top-[3.6rem] h-11 border-l-2 border-dashed border-neg" style={{ left: pct(driveEnd) }}
          title={`Fin du temps de conduite de ${driving!.user}`} role="img" aria-label={`Fin du temps de conduite de ${driving!.user}`} />
      )}
      <div className="absolute inset-x-0 bottom-1 h-4 overflow-hidden font-mono text-xs text-fg-2">
        {ticks.filter((t) => t.at > 0.02 && t.at < 0.98).map((t) => <span key={t.label + t.at} className="absolute -translate-x-1/2" style={{ left: pct(t.at) }}>{t.label}</span>)}
      </div>
      <i className="glide absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-fg-1" style={{ left: pct(now) }} aria-hidden />
      <p data-testid="race-summary" className={`glide absolute top-1.5 z-10 flex items-baseline gap-3 whitespace-nowrap px-2.5 text-sm ${now > 0.5 ? '-translate-x-full flex-row-reverse' : ''}`} style={{ left: pct(now) }}>
        <b className="font-mono text-lg font-bold leading-6">{clock(session.remaining_s)}</b>
        {me?.position != null && <b className="text-lg font-bold italic leading-6">P{me.position}</b>}
        {session.time_of_day_s != null && <span>{trackTime(session.time_of_day_s)} en piste</span>}
        {inPitsS !== null
          ? <span role="timer" className="pop rounded bg-flag px-2 font-bold text-ink-deep">Aux stands <span className="font-mono">{duration(inPitsS)}</span></span>
          : toStop !== undefined && <span>arrêt dans {toStop} {toStop > 1 ? 'tours' : 'tour'}</span>}
        {inPitsS === null && toStop !== undefined && toStopShare !== null && (
          <span aria-hidden data-testid="to-stop" className="h-1.5 w-24 self-center overflow-hidden rounded-full bg-ink-bg/70">
            <i className={`glide block h-full rounded-full ${toStop <= 1 ? 'bg-flag' : 'bg-fg-1'}`} style={{ width: pct(toStopShare) }} />
          </span>
        )}
      </p>
      {hovered && (
        <div role="tooltip" className={`fade absolute top-[6.6rem] z-30 rounded-[10px] border border-line bg-ink-raised px-3 py-2 text-xs ${fromLap(hs!.from) > 0.7 ? '-translate-x-full' : ''}`} style={{ left: pct(fromLap(hs!.from) > 0.7 ? fromLap(hs!.to) : fromLap(hs!.from)) }}>
          <div className="font-medium">Relais {hovered.id + 1} · {hovered.driverId}</div>
          <div className="font-mono text-fg-2">
            {end && todAt(fromLap(hs!.from)) ? `${todAt(fromLap(hs!.from))} → ${todAt(fromLap(hs!.to))} · ` : ''}tours {hs!.from + 1}–{hs!.to}
          </div>
          {wall.planned && !hovered.isDone && <div className="text-fg-2">{hovered.fuel} · {tyreChange(hovered.tyres) === 0 ? 'pneus gardés' : `${tyreChange(hovered.tyres)} pneus`}</div>}
          {rain.some((r) => r.from < fromLap(hs!.to) && r.to > fromLap(hs!.from)) && <div className="text-rain">Pluie probable</div>}
        </div>
      )}
    </section>
  )
}
