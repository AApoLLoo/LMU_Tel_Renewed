// Two laps set side by side: the lap in relief, the corners that cost the most, and every recorded channel, all on one cursor.
import { useEffect, useMemo, useState } from 'react'
import { CHANNELS, FAMILIES, WHEELS } from '../../engine/channels'
import { advance, cornerLosses, reasonOf, type Aligned, type Corner, type Trace } from '../../engine/traces'
import { usePrefs } from '../../prefs'
import { Button } from '../../ui/Button'
import { Curves } from './Curves'
import { Relief } from './Relief'

const MOVE_MS = 450
const SPEEDS = [1, 4]
/** Shown before and after a corner when the curves are framed on it. */
const AROUND_M = 60

const signed = (v: number, digits: number) => {
  // The sign of the rounded value, so a 0.3 never reads +0.
  const r = Number(v.toFixed(digits))
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(digits)}`
}
const tone = (s: number) => (s > 0.005 ? 'text-neg' : s < -0.005 ? 'text-pos' : 'text-fg-2')
const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

const chip = (on: boolean) => `min-h-8 rounded-md px-3 text-sm transition-colors duration-150 ${on ? 'bg-ink-hover text-fg-1' : 'text-fg-3 hover:text-fg-1'}`

export function Explorer({ a, lap, reference }: { a: Aligned; lap: Trace; reference: Trace }) {
  const corners = useMemo(() => cornerLosses(a), [a])
  const [prefs, setPrefs] = usePrefs()
  const last = a.d.length - 1
  const [wanted, setCursor] = useState(0)
  const [frame, setFrame] = useState<[number, number] | null>(null)
  const [wheel, setWheel] = useState<number | null>(null)
  const [speed, setSpeed] = useState(SPEEDS[1]!)
  const [playingOn, setPlayingOn] = useState<Aligned | null>(null)
  const [move, setMove] = useState<{ from: number; to: number } | null>(null)

  // Another lap can be a few metres shorter: what was framed or pointed at stays inside it.
  const cursor = Math.min(wanted, last)
  const to = Math.min(frame?.[1] ?? last, last)
  const from = Math.min(frame?.[0] ?? 0, Math.max(0, to - 1))
  const playing = playingOn === a && cursor < to

  useEffect(() => {
    if (!playing) return
    let before = performance.now()
    let id = requestAnimationFrame(function step() {
      const now = performance.now()
      const elapsed = (now - before) / 1000
      before = now
      setCursor((c) => Math.min(to, advance(a.time, c, elapsed * speed)))
      id = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(id)
  }, [playing, a, speed, to])

  useEffect(() => {
    if (!move) return
    const start = performance.now()
    let id = requestAnimationFrame(function step() {
      const now = performance.now()
      const k = Math.min(1, Math.max(0, (now - start) / MOVE_MS))
      setCursor(move.from + (move.to - move.from) * (1 - (1 - k) ** 3))
      if (k < 1) id = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(id)
  }, [move])

  const point = (i: number) => { setMove(null); setPlayingOn(null); setCursor(i) }
  const goTo = (c: Corner) => {
    const i = a.d.indexOf(c.apex)
    const step = a.d[1]! - a.d[0]!
    const around = Math.round(AROUND_M / step)
    setPlayingOn(null)
    setFrame([Math.max(0, a.d.indexOf(c.from) - around), Math.min(last, a.d.indexOf(c.to) + around)])
    if (still()) setCursor(i)
    else setMove({ from: cursor, to: i })
  }
  const play = () => {
    if (playing) return setPlayingOn(null)
    setMove(null)
    if (cursor >= to || cursor < from) setCursor(from)
    setPlayingOn(a)
  }

  const at = Math.round(cursor)
  const worst = [...corners].sort((p, q) => q.lossS - p.lossS)
  const shown = CHANNELS.filter((c) => prefs.channels.includes(c.id))
  const toggle = (id: string) => setPrefs({ channels: prefs.channels.includes(id) ? prefs.channels.filter((x) => x !== id) : [...prefs.channels, id] })

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="fbt-panel relative h-[30rem] overflow-hidden 2xl:h-[34rem]">
          <Relief a={a} corners={corners} cursor={cursor} />
          <div data-testid="trace-readout" className="pointer-events-none absolute inset-x-5 top-4 flex justify-between gap-4">
            <div>
              <div className={`text-4xl font-semibold italic tabular-nums ${tone(a.delta[at]!)}`}>{signed(a.delta[at]!, 2)} s</div>
              <div className="text-sm text-fg-2">d'écart à <span className="font-mono">{Math.round(a.d[at]!)}</span> m</div>
            </div>
            <div className="text-right">
              <div className="text-4xl font-semibold italic tabular-nums">{Math.round(a.lap.speed[at]!)} km/h</div>
              <div className="text-sm text-fg-2">référence <span className="font-mono">{Math.round(a.ref.speed[at]!)}</span> km/h</div>
            </div>
          </div>
          <div className="pointer-events-none absolute inset-x-5 bottom-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-fg-2">
            <Button variant="primary" className="pointer-events-auto" onClick={play}>{playing ? 'Pause' : 'Rejouer le tour'}</Button>
            <div role="group" aria-label="Vitesse de lecture" className="pointer-events-auto flex gap-1 rounded-[10px] bg-ink-bg p-1">
              {SPEEDS.map((s) => <button key={s} type="button" aria-pressed={s === speed} className={chip(s === speed)} onClick={() => setSpeed(s)}>×{s}</button>)}
            </div>
            <span className="ml-auto flex items-center gap-2">Gagne<i aria-hidden className="h-1.5 w-24 rounded-full" style={{ background: 'linear-gradient(90deg,#34d399,#3e4e68,#f87171)' }} />Perd</span>
            <span className="flex items-center gap-1.5"><i aria-hidden className="size-2.5 rounded-full border-2 border-fg-3" />la référence au même instant</span>
          </div>
        </section>

        <section className="fbt-panel flex max-h-[30rem] flex-col p-5 2xl:max-h-[34rem]">
          <h2 className="font-medium">Où va le temps</h2>
          <p className="mb-3 text-sm text-fg-3">Les virages, du plus coûteux au plus gagnant.</p>
          <ol aria-label="Virages" className="-mx-2 flex flex-col gap-1 overflow-y-auto">
            {worst.map((c) => (
              <li key={c.n}>
                <button type="button" onClick={() => goTo(c)} className="grid min-h-11 w-full grid-cols-[2.25rem_minmax(0,1fr)_auto] items-baseline gap-2 rounded-[9px] px-2 py-2 text-left text-sm transition-colors duration-150 hover:bg-ink-raised">
                  <span className="font-medium">V{c.n}</span>
                  <span className="text-fg-2">{reasonOf(c) || (Math.abs(c.lossS) < 0.05 ? 'pareil' : 'pas de cause nette')}</span>
                  <span className={`font-mono ${tone(c.lossS)}`}>{signed(c.lossS, 2)} s</span>
                </button>
              </li>
            ))}
          </ol>
          {corners.length === 0 && <p className="text-sm text-fg-2">Aucun virage trouvé sur la référence.</p>}
        </section>
      </div>

      <section className="fbt-panel flex flex-col gap-4 p-5">
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
          <h2 className="font-medium">{frame ? `De ${Math.round(a.d[from]!)} à ${Math.round(a.d[to]!)} m` : 'Tour entier'}</h2>
          <div className="flex flex-wrap items-center gap-3">
            {frame ? <Button onClick={() => setFrame(null)}>Voir le tour entier</Button> : <span className="text-sm text-fg-3">Glisse sur les courbes pour agrandir une portion.</span>}
            {shown.some((c) => c.wheels) && (
              <div role="group" aria-label="Roues" className="flex flex-wrap gap-1 rounded-[10px] bg-ink-bg p-1">
                <button type="button" aria-pressed={wheel === null} className={chip(wheel === null)} onClick={() => setWheel(null)}>Les quatre</button>
                {WHEELS.map((w, i) => <button key={w} type="button" aria-pressed={wheel === i} className={chip(wheel === i)} onClick={() => setWheel(i)}>{w}</button>)}
              </div>
            )}
          </div>
        </div>
        <div className="grid gap-x-6 gap-y-1 xl:grid-cols-2">
          {FAMILIES.map((f) => (
            <div key={f} role="group" aria-label={f} className="flex gap-1">
              <span className="w-20 shrink-0 text-sm leading-8 text-fg-3">{f}</span>
              <div className="flex flex-wrap content-start gap-1">
              {CHANNELS.filter((c) => c.family === f).map((c) => (
                <button key={c.id} type="button" aria-pressed={prefs.channels.includes(c.id)} className={chip(prefs.channels.includes(c.id))} onClick={() => toggle(c.id)}>{c.label}</button>
              ))}
              </div>
            </div>
          ))}
        </div>
        <Curves a={a} lap={lap} reference={reference} corners={corners} channels={prefs.channels} wheel={wheel} cursor={cursor} range={[from, to]} onCursor={point} onRange={setFrame} />
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-fg-3">
          <span className="flex items-center gap-1.5"><i aria-hidden className="h-0.5 w-4 bg-us" />tour comparé</span>
          <span className="flex items-center gap-1.5"><i aria-hidden className="h-0.5 w-4 bg-fg-3" />référence</span>
          {wheel === null && shown.some((c) => c.wheels) && <span>Les quatre roues, dans l'ordre : avant gauche (bleu), avant droit (ocre), arrière gauche (turquoise), arrière droit (rose).</span>}
        </p>
      </section>
    </>
  )
}
