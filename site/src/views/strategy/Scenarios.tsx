// Ways to run the race side by side on one time axis: the plan the team follows first, then its scenarios.
// Everything here is played by engine/scenario.ts; edits go to the shared plan, hypotheses stay on this screen.
import { useState, type ReactNode } from 'react'
import { gainSeconds, propose, simulate, targetSavePct, type ScenarioBase, type SimResult, type SimStint } from '../../engine/scenario'
import { hhmm } from '../../engine/stintTimes'
import { duration, seconds, trackTime } from '../../format'
import { addScenario, editScenario, followScenario, MAX_SCENARIOS, removeScenario, setStint, type RacePlan, type Scenario, type StintConfig } from '../../strategy/plan'
import { useStintShortcuts } from '../../strategy/useStintShortcuts'
import { Button } from '../../ui/Button'

type Edit = (fn: (p: RacePlan) => RacePlan) => void

/** The lane of the plan the team follows. */
const PLAN = 'plan'
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
const signed = (s: number) => `${s >= 0 ? '+' : '−'}${Math.abs(s).toFixed(0)} s`
const fr = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',')
const TYRES = { 4: 'quatre pneus neufs', 2: 'deux pneus neufs', 0: 'pneus gardés' } as const

interface Lane { id: string; name: string; stints: Record<string, StintConfig>; savePct: number; sim: SimResult }

/** Full, half or empty: four, two or no new tyre at the stop. A drop: rain tyres. */
function TyreMark({ n, wet = false }: { n: 0 | 2 | 4; wet?: boolean }) {
  if (wet) return <svg viewBox="0 0 10 10" className="size-2.5 shrink-0" role="img" aria-label="pneus pluie"><path d="M5 .5C7 3.4 8.4 5 8.4 6.6a3.4 3.4 0 0 1-6.8 0C1.6 5 3 3.4 5 .5Z" fill="currentColor" /></svg>
  return (
    <svg viewBox="0 0 10 10" className="size-2.5 shrink-0" role="img" aria-label={TYRES[n]}>
      <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="1.6" />
      {n > 0 && <path d={n === 4 ? 'M1 5a4 4 0 0 1 8 0a4 4 0 0 1-8 0' : 'M5 1a4 4 0 0 1 0 8Z'} fill="currentColor" />}
    </svg>
  )
}

function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; text: string; color?: string }[]; onChange: (v: T) => void }) {
  return (
    <div>
      <div className="mb-1 text-xs text-fg-3">{label}</div>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1 rounded-[10px] bg-ink-bg p-1">
        {options.map((o) => (
          <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}
            className={`flex min-h-8 items-center gap-2 rounded-md px-3 text-sm transition-colors duration-150 ${o.id === value ? 'bg-ink-hover text-fg-1' : 'text-fg-2 hover:text-fg-1'}`}>
            {o.color && <span className="size-2.5 rounded-sm" style={{ backgroundColor: o.color }} aria-hidden />}
            {o.text}
          </button>
        ))}
      </div>
    </div>
  )
}

function Slider({ label, value, text, min, max, step, onChange }: { label: string; value: number; text: string; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="block text-sm">
      <span className="flex justify-between"><span className="text-fg-2">{label}</span><span className="font-mono">{text}</span></span>
      <input type="range" aria-label={label} className="mt-1 h-8 w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}

const Panel = ({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) => (
  <section className="nmfs-panel flex flex-col gap-4 p-5">
    <div className="flex min-h-8 items-center justify-between gap-3"><h2 className="font-medium">{title}</h2>{aside}</div>
    {children}
  </section>
)

export function Scenarios({ base: measured, plan, edit, undo, selected, onSelect, tod, actions }: {
  base: ScenarioBase
  plan: RacePlan
  edit: Edit
  undo: () => void
  selected: number | null
  onSelect: (stintId: number) => void
  /** Time of day on track `s` seconds from now (from the start, before the race). */
  tod: (s: number) => number
  actions: ReactNode
}) {
  const [active, setActive] = useState(PLAN)
  const [drag, setDrag] = useState<{ lane: string; id: number; laps: number } | null>(null)
  const [hyp, setHyp] = useState<{ consPct: number; degS?: number; laneS?: number; saveCostS?: number }>({ consPct: 0 })
  const [message, setMessage] = useState('')

  const cons = 1 + hyp.consPct / 100
  const base: ScenarioBase = {
    ...measured,
    fuelPerLap: measured.fuelPerLap * cons, vePerLap: measured.vePerLap * cons,
    tyreDegS: hyp.degS ?? measured.tyreDegS, laneS: hyp.laneS ?? measured.laneS, saveCostS: hyp.saveCostS ?? measured.saveCostS,
  }
  const lanes: Lane[] = [
    { id: PLAN, name: 'Plan suivi', stints: plan.stints, savePct: targetSavePct(base, plan.target) },
    ...plan.scenarios.map((s) => ({ id: s.id, name: s.name, stints: s.stints, savePct: s.save_pct })),
  ].map((l) => {
    const stints = drag?.lane === l.id ? { ...l.stints, [drag.id]: { ...l.stints[drag.id], laps: drag.laps } } : l.stints
    return { ...l, sim: simulate(base, { stints, savePct: l.savePct }) }
  })
  // Deleted by a teammate meanwhile: back to the plan.
  const lane = lanes.find((l) => l.id === active) ?? lanes[0]!
  const ref = lanes[0]!.sim
  const stint = lane.sim.stints.find((s) => s.id === selected)
  const onTrack = (s: SimStint) => base.live && s.id === base.stint

  const change = (laneId: string, id: number, patch: Partial<StintConfig>) =>
    edit((p) => {
      if (laneId === PLAN) return setStint(p, id, patch)
      const sc = p.scenarios.find((s) => s.id === laneId)
      return sc ? editScenario(p, laneId, { stints: { ...sc.stints, [id]: { ...sc.stints[id], ...patch } } }) : p
    })
  const lapsWithin = (s: SimStint, laps: number) => Math.min(s.maxLaps, Math.max((onTrack(s) ? base.ranLaps : 0) + 1, laps))
  const nudge = stint ? (d: number) => change(lane.id, stint.id, { laps: lapsWithin(stint, stint.to - stint.from + d) }) : null
  useStintShortcuts({ nudge, undo })

  const full = plan.scenarios.length >= MAX_SCENARIOS
  /** Past stints are facts, not part of a scenario. */
  const coming = (stints: Lane['stints']) => Object.fromEntries(Object.entries(stints).filter(([id]) => Number(id) >= base.stint))
  const duplicate = () => {
    const names = new Set(plan.scenarios.map((s) => s.name))
    let n = 1
    while (names.has(`Variante ${n}`)) n++
    const sc: Scenario = { id: newId(), name: `Variante ${n}`, stints: coming(lane.stints), save_pct: Math.round(lane.savePct * 10) / 10 }
    edit((p) => addScenario(p, sc))
    setActive(sc.id)
    setMessage('')
  }
  const suggest = () => {
    const known = new Set(plan.scenarios.map((s) => s.name))
    const found = propose(base, lanes[0]!).filter((v) => !known.has(v.name)).slice(0, MAX_SCENARIOS - plan.scenarios.length)
      .map((v): Scenario => ({ id: newId(), name: v.name, stints: coming(v.stints), save_pct: v.savePct }))
    if (found.length) edit((p) => found.reduce(addScenario, p))
    setMessage(found.length ? '' : full ? `${MAX_SCENARIOS} scénarios au plus : supprimes-en un d’abord.` : 'Aucune autre variante ne bat le plan suivi avec ces hypothèses.')
  }
  const follow = () => {
    const sc = plan.scenarios.find((s) => s.id === lane.id)
    if (!sc) return
    const keep = 1 - sc.save_pct / 100
    const target = sc.save_pct > 0 ? { fuel_per_lap: measured.fuelPerLap * keep, ve_per_lap: measured.vePerLap * keep } : null
    edit((p) => followScenario(p, sc, base.live ? base.stint : null, target))
    setActive(PLAN)
    setMessage(`L’équipe suit maintenant « ${sc.name} ». Ctrl + Z pour revenir en arrière.`)
  }

  // One axis for every lane: from the start of the stint on track to the last car home.
  const t0 = Math.min(0, ...lanes.map((l) => l.sim.stints[0]?.startS ?? 0))
  const t1 = Math.max(base.remainingS, ...lanes.map((l) => l.sim.stints.at(-1)?.endS ?? 0), t0 + 1)
  const x = (t: number) => `${((t - t0) / (t1 - t0)) * 100}%`
  const scale = tod(1) - tod(0)
  const step = [900, 1800, 3600, 7200, 10800, 14400].find((k) => ((t1 - t0) * scale) / k <= 12) ?? 21600
  const ticks: number[] = []
  for (let at = Math.ceil(tod(t0) / step) * step; at < tod(t1); at += step) ticks.push((at - tod(0)) / scale)

  const lapsAt = (e: React.PointerEvent, s: SimStint) => {
    const box = e.currentTarget.closest('[data-testid=lane-track]')!.getBoundingClientRect()
    const t = t0 + ((e.clientX - box.left) / box.width) * (t1 - t0)
    return lapsWithin(s, Math.round((t - s.startS) / ((s.endS - s.startS) / (s.to - s.from))))
  }
  const release = (e: React.PointerEvent) => {
    e.stopPropagation()
    if (!drag) return
    const { lane: laneId, id, laps } = drag
    setDrag(null)
    if (laps !== lanes.find((l) => l.id === laneId)?.stints[id]?.laps) change(laneId, id, { laps })
  }

  const isWet = (l: Lane) => l.sim.stints.some((s) => s.wet)
  const here = (s: number) => hhmm(base.nowMs === null ? null : base.nowMs + s * 1000)
  const wheelMax = Math.max(1, base.driveMaxS, ...Object.values(lane.sim.wheel))
  const alertText = lane.sim.alerts.map((a) =>
    a.kind === 'away' ? `Relais ${a.stint! + 1} : ${a.user} n’est pas disponible` : a.kind === 'tyres' ? `${lane.sim.tyres} pneus pour ${base.tyresAvailable} autorisés` : a.kind === 'over_max' ? `${a.user} dépasse le maximum` : `${a.user} n’atteint pas le minimum`)

  return (
    <>
      <Panel title="Scénarios" aside={
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={full} onClick={duplicate}>Dupliquer</Button>
          <Button onClick={suggest}>Proposer</Button>
          {actions}
        </div>
      }>
        <p role="status" className="-mt-3 text-sm text-fg-2 empty:hidden">{message}</p>
        {ref.stints.length === 0 && <p className="text-fg-2">Rien à simuler : il faut une durée de course et un temps au tour, dans les réglages.</p>}
        <div className="flex flex-col gap-2">
          {lanes.map((l) => {
            const gain = gainSeconds(l.sim, ref)
            const on = l.id === lane.id
            return (
              <div key={l.id} data-testid="lane" className={`grid gap-x-4 gap-y-2 rounded-[10px] p-2 lg:grid-cols-[15rem_minmax(0,1fr)] ${on ? 'bg-ink-raised' : 'hover:bg-ink-raised/50'}`}>
                <button type="button" aria-pressed={on} onClick={() => setActive(l.id)} className="min-w-0 rounded-md px-2 text-left">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium" title={l.name}>{l.name}</span>
                    {/* Nothing here knows the pace of a wet lap. */}
                    {l.id !== PLAN && (isWet(l) !== isWet(lanes[0]!) ? <span className="whitespace-nowrap text-xs text-rain">{isWet(l) ? 's’il pleut' : 's’il fait sec'}</span>
                      : <b className={`whitespace-nowrap font-mono ${Math.abs(gain) < 1 ? 'text-fg-2' : gain > 0 ? 'text-pos' : 'text-neg'}`}>{signed(gain)}</b>)}
                  </span>
                  <span className="block text-xs text-fg-3">
                    <span data-testid="lane-laps" className="font-mono text-fg-2">{fr(l.sim.laps)}</span> tours, {l.sim.stops} arrêts, {l.sim.tyres} pneus
                    {l.sim.alerts.length > 0 && <span className="text-flag">, {l.sim.alerts.length === 1 ? '1 alerte' : `${l.sim.alerts.length} alertes`}</span>}
                  </span>
                </button>
                <div data-testid="lane-track" className="relative h-11 touch-none select-none">
                  {l.sim.stints.map((s, i) => (
                    <button key={s.id} type="button" aria-label={`${l.name}, relais ${s.id + 1} · ${s.driver}`} data-laps={s.to - s.from}
                      onClick={() => { setActive(l.id); onSelect(s.id) }}
                      title={`Relais ${s.id + 1} · ${s.driver} · ${s.to - s.from} tours · ${s.wet ? 'pneus pluie' : i ? TYRES[s.tyres] : 'départ'}`}
                      className={`stint absolute inset-y-0 overflow-hidden rounded-md border-r-2 border-transparent bg-clip-padding px-1.5 text-left text-xs font-semibold leading-tight text-ink-deep ${on && s.id === selected ? 'outline outline-2 outline-offset-1 outline-white' : ''} ${on ? '' : 'brightness-[.8]'}`}
                      style={{ left: x(s.startS), width: `${((s.endS - s.startS) / (t1 - t0)) * 100}%`, backgroundColor: s.color }}>
                      <span className="stint-name block truncate">{s.driver}</span>
                      <span className="stint-load flex items-center gap-1 font-mono">{(i > 0 || s.wet) && <TyreMark n={s.tyres} wet={s.wet} />}{s.to - s.from}</span>
                      {i < l.sim.stints.length - 1 && (
                        <span data-testid={`edge-${s.id}`} aria-hidden className="absolute inset-y-0 right-0 w-3 cursor-ew-resize border-r-4 border-ink-deep/30 hover:border-ink-deep"
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => {
                            e.stopPropagation()
                            if (e.button !== 0) return
                            e.currentTarget.setPointerCapture?.(e.pointerId)
                            setActive(l.id)
                            onSelect(s.id)
                            setDrag({ lane: l.id, id: s.id, laps: s.to - s.from })
                          }}
                          onPointerMove={(e) => { if (drag?.lane === l.id && drag.id === s.id) setDrag({ ...drag, laps: lapsAt(e, s) }) }}
                          onPointerUp={release} onPointerCancel={() => setDrag(null)} />
                      )}
                    </button>
                  ))}
                  {base.live && <i aria-hidden className="pointer-events-none absolute -inset-y-1 w-0.5 bg-fg-1" style={{ left: x(0) }} />}
                </div>
              </div>
            )
          })}
          <div className="grid gap-x-4 px-2 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <span className="hidden items-center gap-1.5 px-2 text-xs text-fg-3 lg:flex"><TyreMark n={4} />neufs <TyreMark n={2} />deux <TyreMark n={0} />gardés <TyreMark n={4} wet />pluie</span>
            <div className="relative h-4 font-mono text-xs text-fg-3">
              {ticks.filter((t) => t > t0 + (t1 - t0) * 0.02 && t < t1 - (t1 - t0) * 0.02).map((t) => <span key={t} className="absolute -translate-x-1/2" style={{ left: x(t) }}>{trackTime(tod(t))}</span>)}
            </div>
          </div>
        </div>
      </Panel>

      <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-[1.4fr_1fr_1fr]">
        <Panel title={lane.name} aside={lane.id !== PLAN && (
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => edit((p) => removeScenario(p, lane.id))}>Supprimer</Button>
            <Button variant="primary" onClick={follow}>Suivre ce plan</Button>
          </div>
        )}>
          {lane.id !== PLAN && (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-xs text-fg-3">Nom
                <input key={lane.id + lane.name} defaultValue={lane.name} maxLength={60}
                  onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== lane.name) edit((p) => editScenario(p, lane.id, { name })) }}
                  className="mt-1 min-h-10 w-full rounded-lg border border-line bg-ink-bg px-3 text-sm text-fg-1" />
              </label>
              <label className="block text-xs text-fg-3">Économie sur chaque tour (%)
                <input key={lane.id + lane.savePct} type="number" min={0} max={20} step={0.5} defaultValue={lane.savePct}
                  onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 20 && v !== lane.savePct) edit((p) => editScenario(p, lane.id, { save_pct: v })) }}
                  className="mt-1 min-h-10 w-full rounded-lg border border-line bg-ink-bg px-3 font-mono text-sm text-fg-1" />
              </label>
            </div>
          )}
          {lane.id === PLAN && plan.target && (
            <p className="flex flex-wrap items-center justify-between gap-2 text-sm text-fg-2">
              <span>Le plan demande <b className="font-mono">{fr(plan.target.fuel_per_lap, 2)} L</b>{plan.target.ve_per_lap > 0 && <> et <b className="font-mono">{fr(plan.target.ve_per_lap)} %</b> d’énergie</>} par tour.</span>
              <Button variant="ghost" onClick={() => edit((p) => ({ ...p, target: null }))}>Ne plus économiser</Button>
            </p>
          )}
          {stint ? (
            <>
              <div>
                <h3 className="text-2xl font-bold italic">Relais {stint.id + 1}</h3>
                <p className="text-sm text-fg-2">
                  {stint.driver}, de <span className="font-mono">{trackTime(tod(stint.startS))}</span> à <span className="font-mono">{trackTime(tod(stint.endS))}</span>, tours <span className="font-mono">{stint.from + 1}–{stint.to}</span>
                  {base.nowMs !== null && <>. À ta montre : <span className="font-mono">{here(stint.startS)}</span> à <span className="font-mono">{here(stint.endS)}</span></>}
                </p>
                {stint.away && <p className="text-sm text-flag">{stint.driver} n’est pas disponible à ce moment.</p>}
              </div>
              <div>
                <div className="mb-1 text-xs text-fg-3">Longueur</div>
                <div className="flex items-center gap-2">
                  <button type="button" aria-label="Raccourcir le relais" onClick={() => nudge!(-1)} className="size-10 rounded-lg bg-ink-hover text-lg hover:bg-fg-3/40">−</button>
                  <span className="min-w-16 text-center font-mono text-2xl font-bold">{stint.to - stint.from}</span>
                  <button type="button" aria-label="Allonger le relais" onClick={() => nudge!(1)} className="size-10 rounded-lg bg-ink-hover text-lg hover:bg-fg-3/40">+</button>
                  <span className="ml-2 text-sm text-fg-3">{stint.maxLaps} tours au plus avec un plein</span>
                </div>
              </div>
              {onTrack(stint) ? <p className="text-sm text-fg-3">En piste : seule sa fin peut encore changer.</p> : (
                <>
                  <Segments label="Pilote" value={stint.driver} onChange={(driver) => change(lane.id, stint.id, { driver })}
                    options={base.drivers.map((d) => ({ id: d.user, text: d.user, color: d.color }))} />
                  {stint.stopS > 0 && (
                    <>
                      <Segments label="Pneus à l’arrêt" value={stint.wet ? 'wet' : String(stint.tyres) as '4' | '2' | '0'}
                        onChange={(t) => change(lane.id, stint.id, { tyres: t === 'wet' ? '4' : t, wet: t === 'wet' || undefined })}
                        options={[{ id: '4', text: 'Quatre' }, { id: '2', text: 'Deux' }, { id: '0', text: 'Garder' }, { id: 'wet', text: 'Pluie' }]} />
                      <p className="text-sm text-fg-2">
                        Arrêt de <span className="font-mono">{seconds(stint.stopS, 0)}</span>, plus <span className="font-mono">{seconds(base.laneS, 0)}</span> de voie.
                        {stint.tyreAge > 0 && <> Pneus de <span className="font-mono">{Math.round(stint.tyreAge)}</span> tours au départ du relais.</>}
                      </p>
                    </>
                  )}
                </>
              )}
            </>
          ) : <p className="text-sm text-fg-2">Choisis un relais pour changer son pilote, ses pneus ou sa longueur. Son bord droit se tire aussi à la souris.</p>}
        </Panel>

        <div className="flex flex-col gap-4 2xl:contents">
        <Panel title="Au volant à l’arrivée">
          {alertText.length > 0 && <ul className="text-sm text-flag">{alertText.map((t) => <li key={t}>{t}</li>)}</ul>}
          <ul className="flex flex-col gap-3">
            {base.drivers.map((d) => {
              const s = lane.sim.wheel[d.user] ?? 0
              return (
                <li key={d.user} className="text-sm">
                  <span className="flex justify-between gap-2"><span className="truncate">{d.user}</span><span className="font-mono">{duration(s)}</span></span>
                  <span className="relative mt-1 block h-2 rounded-full bg-ink-bg">
                    <i className="glide block h-full rounded-full" style={{ width: `${(s / wheelMax) * 100}%`, backgroundColor: d.color }} />
                    {[base.driveMinS, base.driveMaxS].map((m, k) => m > 0 && <i key={k} title={`${k ? 'Maximum' : 'Minimum'} ${duration(m)}`} className="absolute -inset-y-1 w-0.5 bg-fg-1" style={{ left: `calc(${Math.min(100, (m / wheelMax) * 100)}% - 1px)` }} />)}
                  </span>
                </li>
              )
            })}
          </ul>
          {(base.driveMinS > 0 || base.driveMaxS > 0) && (
            <p className="text-xs text-fg-3">Traits : {[base.driveMinS > 0 && `minimum ${duration(base.driveMinS)}`, base.driveMaxS > 0 && `maximum ${duration(base.driveMaxS)}`].filter(Boolean).join(', ')}</p>
          )}
        </Panel>

        <Panel title="Hypothèses" aside={<Button variant="ghost" onClick={() => setHyp({ consPct: 0 })}>Revenir aux mesures</Button>}>
          <Slider label="Consommation" value={hyp.consPct} min={-10} max={10} step={0.5} text={`${fr(base.fuelPerLap, 2)} L${base.vePerLap > 0 ? `, ${fr(base.vePerLap)} %` : ''}`} onChange={(consPct) => setHyp({ ...hyp, consPct })} />
          <Slider label="Usure des pneus" value={base.tyreDegS} min={0} max={0.5} step={0.01} text={`${fr(base.tyreDegS, 2)} s par tour`} onChange={(degS) => setHyp({ ...hyp, degS })} />
          <Slider label="Voie des stands" value={base.laneS} min={10} max={90} step={1} text={seconds(base.laneS, 0)} onChange={(laneS) => setHyp({ ...hyp, laneS })} />
          <Slider label="Coût d’1 % économisé" value={base.saveCostS} min={0} max={0.5} step={0.01} text={`${fr(base.saveCostS, 2)} s par tour`} onChange={(saveCostS) => setHyp({ ...hyp, saveCostS })} />
          <p className="text-xs text-fg-3">Pour voir l’effet, rien n’est enregistré. Les écarts comparent les plans entre eux : ni trafic, ni pluie, ni neutralisation.</p>
        </Panel>
        </div>
      </div>
    </>
  )
}
