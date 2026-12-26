// The session being driven, on one page: final once it is over, provisional until then.
import { Flag, Repeat, Timer } from 'lucide-react'
import { useState } from 'react'
import { carClass } from '../../classes'
import { useDashboard } from '../../dashboard/context'
import { calculateDriveTime, drivenSeconds } from '../../engine/driveTime'
import { driverPace } from '../../engine/driverPace'
import { currentStint, driveInputs } from '../../engine/inputs'
import { bestLap, isOver, lapBars, me, moments, recapText, type Moment } from '../../engine/recap'
import { reviewStints } from '../../engine/stintReview'
import { duration, gapText, lapTime, seconds, WAITING } from '../../format'
import { useSampled } from '../../live/useLive'
import type { LapRecord } from '../../protocol'
import { useStrategy } from '../../strategy/useStrategy'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Stat } from '../../ui/Stat'
import { DriverPaceCard, DriveTimeCard } from '../strategy/AlertCards'
import { StintReview } from '../strategy/StintReview'
import { useSharedWall } from '../wall/WallContext'

function CopyButton({ text }: { text: string }) {
  const [said, setSaid] = useState<string | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setSaid('Résumé copié')
    } catch {
      setSaid('Copie refusée par le navigateur')
    }
    setTimeout(() => setSaid(null), 2500)
  }
  return <Button variant="primary" onClick={() => void copy()}><span role="status">{said ?? 'Copier pour l’équipe'}</span></Button>
}

function Pace({ laps, colorOf }: { laps: LapRecord[]; colorOf: (user: string) => string }) {
  const drivers = [...new Set(laps.map((l) => l.driver))]
  return (
    <Card title="Tour par tour : plus la barre est haute, plus le tour est lent">
      <div role="img" aria-label={`Écart au meilleur tour sur ${laps.length} tours`} className="mt-4 flex h-36 items-end gap-px border-b border-line">
        {lapBars(laps).map(({ lap, over, height }) => (
          <i key={lap.lap} title={`Tour ${lap.lap} · ${lap.driver} · ${lap.pit_lap ? 'arrêt au stand' : `${lapTime(lap.lap_time)}${over === null ? '' : ` (+${over.toFixed(1)} s)`}`}${lap.invalidated ? ' · invalidé' : ''}`}
            className={`grow min-w-0 flex-1 hover:brightness-150 ${lap.pit_lap ? 'bg-ink-hover' : 'rounded-t-sm'} ${lap.invalidated ? 'opacity-45' : ''}`}
            style={{ height: `${Math.max(3, height * 100)}%`, backgroundColor: lap.pit_lap ? undefined : colorOf(lap.driver), animationDelay: `${Math.min(900, lap.lap * 6)}ms` }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between font-mono text-xs text-fg-3"><span>Tour {laps[0]!.lap}</span><span>Tour {laps[laps.length - 1]!.lap}</span></div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-2">
        {drivers.map((d) => <span key={d} className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ backgroundColor: colorOf(d) }} />{d}</span>)}
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-ink-hover" />Arrêt au stand</span>
      </div>
    </Card>
  )
}

const ICON: Record<Moment['kind'], { icon: typeof Flag; color: string }> = {
  best: { icon: Timer, color: 'text-best' }, stop: { icon: Repeat, color: 'text-us' }, caution: { icon: Flag, color: 'text-flag' },
}

function Moments({ items, fromNow }: { items: Moment[]; /** Nobody told of the yellows before. */ fromNow: boolean }) {
  return (
    <Card title="Moments clés">
      {items.length === 0 && <p className="text-sm text-fg-2">Rien à signaler pour l’instant.</p>}
      <ol tabIndex={0} aria-label="Moments clés" className="max-h-80 overflow-y-auto pr-3">
        {items.map((m) => {
          const { icon: Icon, color } = ICON[m.kind]
          return (
            <li key={`${m.kind}${m.lap}${m.title}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 text-sm last:border-0">
              <span className="w-16 shrink-0 font-mono text-xs text-fg-3">Tour {m.lap}</span>
              <Icon size={16} strokeWidth={1.75} className={`shrink-0 ${color}`} aria-hidden />
              <span className="min-w-40 flex-1 font-medium">{m.title}</span>
              <span className="shrink-0 text-fg-2">{m.text}</span>
            </li>
          )
        })}
      </ol>
      {fromNow && <p className="mt-2 text-xs text-fg-3">Neutralisations : seulement celles vues depuis l’ouverture de cette page.</p>}
    </Card>
  )
}

/** `onImage`: makes the picture of this race; absent where races are not kept. */
export function Session({ onImage }: { onImage?: (sessionId: string) => void }) {
  const { store, members, editStrategy } = useDashboard()
  const state = useSampled(store)
  const { plan } = useStrategy(store, editStrategy)
  const cautions = useSharedWall().wall?.history.cautions ?? []
  const { field, laps } = state
  if (!field || !laps.length) return <Card title="Résumé"><p className="text-fg-2">Le résumé se remplit dès le premier tour bouclé, et devient définitif à l’arrivée.</p></Card>

  const car = me(field)
  const over = isOver(field)
  const team = driveInputs(state, plan, { members })
  const drive = calculateDriveTime(team)
  const pace = driverPace(laps)
  const best = bestLap(laps)
  const stopped = laps.flatMap((l) => (l.pit_lap && l.stationary_s !== null ? [l.stationary_s] : []))
  const cls = car && carClass(car.class)
  return (
    <div className="enter flex flex-col gap-4">
      <section className="nmfs-panel relative overflow-hidden p-6">
        {over && <i aria-hidden className="chequer absolute inset-x-0 top-0 h-3" />}
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
          <div>
            <h2 className="text-fg-2">{field.session.track} · {over ? 'résultat final' : 'provisoire, course en cours'}</h2>
            <div className="mt-1 flex items-end gap-4">
              <span className="text-8xl font-bold italic leading-none">{car?.position == null ? WAITING : `P${car.position}`}</span>
              {cls && (
                <span className="flex items-center gap-2 pb-1">
                  <span className="rounded px-1.5 text-xs font-bold text-black" style={{ backgroundColor: cls.color }}>{cls.label}</span>
                  {car.class_position != null && <span className="text-fg-2">P{car.class_position} de la classe</span>}
                </span>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-3">
            <Stat label="Tours" value={String(car?.laps ?? laps.length)} />
            <Stat label="Écart au leader" value={car?.position === 1 ? 'en tête' : gapText(car?.gap_leader_s ?? null, car?.laps_behind_leader ?? null)} />
            <Stat label="Meilleur tour" value={lapTime(best?.lap_time)} tone="text-best" />
            <Stat label="Arrêts" value={car ? String(car.pit_stops) : WAITING} />
            <Stat label="Temps à l’arrêt" value={stopped.length ? duration(stopped.reduce((a, b) => a + b, 0)) : WAITING} />
            <Stat label="Arrêt le plus court" value={seconds(stopped.length ? Math.min(...stopped) : null, 0)} />
          </div>
          <div className="flex flex-wrap gap-2">
            {over && onImage && state.session?.kind === 'race' && <Button onClick={() => onImage(state.session!.session_id)}>Image à partager</Button>}
            <CopyButton text={recapText({ field, laps, pace, driven: drivenSeconds(laps) })} />
          </div>
        </div>
      </section>
      <Pace laps={laps} colorOf={(user) => team.drivers.find((d) => d.user === user)?.color ?? '#7a8296'} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Moments items={moments(laps, cautions)} fromNow={state.cautions === null} />
        <div className="flex min-w-0 flex-col gap-4">
          <DriverPaceCard rows={pace} />
          <DriveTimeCard rows={drive.rows} minAtRisk={drive.minAtRisk} maxSeconds={plan.race.drive_max_s} />
        </div>
      </div>
      <StintReview reviews={reviewStints({ runs: state.stints, laps, plan, session: state.session?.session_id ?? null, currentIndex: over ? -1 : currentStint(state) })} />
    </div>
  )
}
