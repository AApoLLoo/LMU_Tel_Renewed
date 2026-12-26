// A kept race, run again: the circuit with every car, the order, and where our place was decided.
import { Flag, Pause, Play, Repeat, Swords, Timer } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { carClass } from '../../classes'
import { DashboardContext, useDashboard, type DashboardValue, type RaceSource } from '../../dashboard/context'
import { useAsk } from '../../dashboard/useAsk'
import { judged, momentsOf, replay, type Replay as Race, type ReplayMoment } from '../../engine/replay'
import { clock, dateText, gapText, WAITING } from '../../format'
import { createLiveStore } from '../../live/store'
import type { Field, FieldVehicle, SeasonSession } from '../../protocol'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Chips } from '../../ui/Chips'
import { Failed } from '../../ui/Failed'
import { Kbd } from '../../ui/Kbd'
import { Loading } from '../../ui/Loading'
import { TrackMap } from '../map/TrackMap'
import type { Circuit } from '../map/track'
import { ended } from './ended'
import { GapLine } from './GapLine'

const TICK_MS = 100
const SPEEDS = ['1', '10', '60', '300'] as const
type Speed = (typeof SPEEDS)[number]
/** A key moment is shown from a little before. */
const LEAD_S = 20

function Order({ field }: { field: Field }) {
  const us = field.vehicles.find((v) => v.is_player)
  const [all, setAll] = useState(false)
  const own = field.vehicles.filter((v) => v.class === us?.class)
  const several = own.length < field.vehicles.length
  const shown = all || !several ? field.vehicles : own
  const placeOf = (v: FieldVehicle) => (all ? v.position : v.class_position)
  return (
    <Card className="flex max-h-[32rem] flex-col">
      <div className="mb-2 flex min-h-9 items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-fg-2">Classement</h2>
        {several && <Chips label="Voitures du classement" items={[{ id: 'own', label: 'Ma classe' }, { id: 'all', label: 'Toutes' }]} value={all ? 'all' : 'own'} onChange={(v) => setAll(v === 'all')} />}
      </div>
      <ol aria-label="Classement" tabIndex={0} className="-mr-2 min-h-0 flex-1 overflow-y-auto pr-2">
        {shown.map((v) => {
          const cls = carClass(v.class)
          return (
            <li key={`${v.id}${v.vehicle}`} aria-current={v.is_player ? 'true' : undefined} className={`flex items-center gap-2 border-b border-line px-1 py-1 text-sm ${v.is_player ? 'bg-us/15 font-bold' : ''}`}>
              <span className="w-6 shrink-0 text-right font-mono">{placeOf(v)}</span>
              <span className="min-w-9 shrink-0 rounded px-1 text-center text-xs font-bold text-black" style={{ backgroundColor: cls.color }}>{cls.label}</span>
              <span className="min-w-0 flex-1 truncate">{v.driver}</span>
              {v.in_pits && <span className="rounded bg-flag px-1 text-xs font-bold text-black">Stand</span>}
              {v.finish_status > 0 && <span className="text-xs text-fg-3">{v.finish_status === 1 ? 'arrivé' : v.finish_status === 2 ? 'abandon' : 'disqualifié'}</span>}
              <span className="w-16 shrink-0 text-right font-mono text-fg-2">{v.position === 1 ? 'leader' : gapText(v.gap_leader_s, v.laps_behind_leader)}</span>
            </li>
          )
        })}
      </ol>
      <p className="mt-2 text-xs text-fg-3">Écart au leader de la course.</p>
    </Card>
  )
}

const ICON: Record<ReplayMoment['kind'], { icon: typeof Flag; color: string }> = {
  best: { icon: Timer, color: 'text-best' }, stop: { icon: Repeat, color: 'text-us' }, caution: { icon: Flag, color: 'text-flag' }, turn: { icon: Swords, color: 'text-fg-1' },
}

function Moments({ items, onJump }: { items: ReplayMoment[]; onJump: (t: number) => void }) {
  return (
    <Card title="Moments clés : un clic y va, 20 s avant">
      {items.length === 0 && <p className="text-sm text-fg-2">Rien à signaler.</p>}
      <ol aria-label="Moments clés" className="grid gap-x-6 lg:grid-cols-2">
        {items.map((m) => {
          const { icon: Icon, color } = ICON[m.kind]
          return (
            <li key={`${m.kind}${m.at_s}${m.title}`} className="border-b border-line">
              <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded px-1 py-2 text-left text-sm hover:bg-ink-raised" onClick={() => onJump(m.at_s - LEAD_S)}>
                <span className="w-16 shrink-0 font-mono text-xs text-fg-3">Tour {Math.max(1, m.lap)}</span>
                <Icon size={16} strokeWidth={1.75} className={`shrink-0 ${color}`} aria-hidden />
                <span className="min-w-40 flex-1 font-medium">{m.title}</span>
                <span className="shrink-0 text-fg-2">{m.text}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </Card>
  )
}

/** Space belongs to whoever has the focus, when it means something there. */
const typing = (e: KeyboardEvent) => e.target instanceof Element && e.target.closest('button, select, textarea, a, [role="button"], input:not([type="range"])') !== null

function Player({ r, circuit }: { r: Race; circuit: Circuit | null }) {
  const [t, setT] = useState(r.from)
  const [speed, setSpeed] = useState<Speed>('60')
  const [playing, setPlaying] = useState(false)
  const field = useMemo(() => r.at(t), [r, t])
  const rivals = useMemo(() => judged(r), [r])
  const moments = useMemo(() => momentsOf(r, rivals), [r, rivals])
  // The map reads a store of its own: the race on screen is not the one being driven.
  const [value] = useState<DashboardValue>(() => {
    const store = createLiveStore()
    store.apply({ t: 'session', ...r.record.session }, 0)
    return { store, team: { id: '', role: null }, members: [], editStrategy: () => {}, loadTrack: () => Promise.resolve(circuit), readOnly: true }
  })
  useEffect(() => value.store.apply({ t: 'field', ...field }, Date.now()), [value, field])

  const over = t >= r.to
  const running = playing && !over
  useEffect(() => {
    if (!running) return
    let last = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      const step = ((now - last) / 1000) * Number(speed)
      last = now
      setT((at) => Math.min(r.to, at + step))
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [running, speed, r])

  const toggle = useCallback(() => {
    if (over) setT(r.from)
    setPlaying(over || !playing)
  }, [over, playing, r])
  const jump = useCallback((to: number) => setT(Math.min(r.to, Math.max(r.from, to))), [r])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ' ' || typing(e)) return
      e.preventDefault()
      toggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle])

  const us = field.vehicles.find((v) => v.is_player)
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Card className="flex h-[32rem] flex-col">
          {circuit
            ? <DashboardContext.Provider value={value}><TrackMap everyMs={TICK_MS} /></DashboardContext.Provider>
            : <p className="m-auto p-6 text-sm text-fg-2">Le tracé de ce circuit n’est pas connu : le classement et les écarts, eux, sont là.</p>}
        </Card>
        <Order field={field} />
      </div>
      <Card title="La course en un trait : l’écart avec ceux qui ont fini autour de nous">
        <GapLine r={r} rivals={rivals} t={t} onJump={jump} />
        <input type="range" aria-label="Moment de la course" aria-valuetext={`${clock(t - r.from)}, tour ${us?.laps ?? 0}`} min={r.from} max={r.to} step="any" value={t} onChange={(e) => setT(Number(e.target.value))} className="mt-2 w-full" />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="primary" className="flex w-28 items-center justify-center gap-2" onClick={toggle}>
            {running ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}{running ? 'Pause' : 'Lecture'}
          </Button>
          <Chips label="Vitesse" items={SPEEDS.map((id) => ({ id, label: `×${id}` }))} value={speed} onChange={setSpeed} />
          <span className="font-mono text-lg">{clock(t - r.from)}</span>
          <span className="text-sm text-fg-2">{us?.class_position == null ? WAITING : `Nous : P${us.class_position} de la classe, tour ${Math.min((us.laps ?? 0) + 1 - r.shift, r.record.laps.at(-1)?.lap ?? Infinity)}`}</span>
          {field.session.game_phase === 6 && <span className="rounded bg-flag px-2 text-xs font-bold text-black">Neutralisation</span>}
          <span className="ml-auto text-xs text-fg-3"><Kbd>Espace</Kbd> lecture ou pause</span>
        </div>
        <p className="mt-3 max-w-prose text-xs text-fg-3">Places et écarts sont exacts chaque fois qu’une voiture passe la ligne. Entre deux passages, sa position sur le circuit est estimée.</p>
      </Card>
      <Moments items={moments} onJump={jump} />
    </>
  )
}

function Loaded({ races, session }: { races: RaceSource; session: string }) {
  const { loadTrack } = useDashboard()
  const { data, error, again } = useAsk(useCallback(async () => {
    const [record, circuit] = await Promise.all([races.load(session), loadTrack?.(session).catch(() => null) ?? null])
    return { r: replay(record, circuit), circuit }
  }, [races, session, loadTrack]))
  if (error) return <Failed why="Le serveur n'a pas envoyé cette course." onRetry={again} />
  if (!data) return <Loading />
  if (!data.r) return <p className="nmfs-panel max-w-prose p-5 text-fg-2">Les heures de passage de cette course n’ont pas été gardées : elle s’est courue avant la version 0.2.0, ou l’appli a été ouverte en cours de route. On ne peut pas la revoir ; son image, elle, reste possible.</p>
  return <Player r={data.r} circuit={data.circuit} />
}

export function Replay({ races, all, chosen, onChoose, onImage }: { races: RaceSource; all: SeasonSession[]; chosen: SeasonSession; onChoose: (id: string) => void; onImage: () => void }) {
  return (
    <div className="enter flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Course" value={chosen.session_id} onChange={(e) => onChoose(e.target.value)} className="min-h-10 min-w-0 max-w-full rounded-[9px] border border-line bg-ink-bg px-3 text-sm">
          {all.map((r) => <option key={r.session_id} value={r.session_id}>{r.track} · {dateText(r.started_at_ms)} · {ended(r)}</option>)}
        </select>
        <Button onClick={onImage}>Image à partager</Button>
      </div>
      <Loaded key={chosen.session_id} races={races} session={chosen.session_id} />
    </div>
  )
}
