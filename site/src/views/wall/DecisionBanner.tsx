// A decision, not an alert: the caution or the rain asked as a closed question, with "box this lap" on R.
import { CloudRain, Flag } from 'lucide-react'
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { timeToLine } from '../../engine/timeToLine'
import { seconds } from '../../format'
import { boxThisLap } from '../../strategy/plan'
import { typing } from '../../strategy/useStintShortcuts'
import { Kbd } from '../../ui/Kbd'
import type { WallData } from './useWall'

const mss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

function Banner({ icon, title, children, primary, onPrimary, onKeep, tone }: {
  icon: ReactNode; title: string; children?: ReactNode; primary: string; onPrimary: () => void; onKeep: () => void; tone: 'flag' | 'rain'
}) {
  return (
    <section className={`flex flex-wrap items-center gap-x-6 gap-y-3 rounded-[14px] px-5 py-4 text-[#1d1906] ${tone === 'flag' ? 'bg-flag' : 'bg-rain'}`}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-1" aria-hidden>{icon}</span>
        <div className="min-w-0">
          <h2 className="text-lg font-bold uppercase italic">{title}</h2>
          {children}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onPrimary} aria-keyshortcuts="R" className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#1d1906] px-4 font-medium text-flag hover:bg-black">
          {primary} <span aria-hidden><Kbd>R</Kbd></span>
        </button>
        <button type="button" onClick={onKeep} className="h-9 rounded-lg border border-[#1d1906]/40 px-4 font-medium hover:bg-black/10">Garder le plan</button>
      </div>
    </section>
  )
}

export function DecisionBanner({ wall }: { wall: WallData }) {
  const { cautionCall, rainCall, history, current, next, input, state, edit } = wall
  const [keptCaution, setKeptCaution] = useState<number | null>(null)
  // "Garder le plan" on the rain holds until the rain call changes.
  const [rain, setRain] = useState({ action: rainCall?.action, kept: false })
  if (rain.action !== rainCall?.action) setRain({ action: rainCall?.action, kept: false })

  const open = history.cautions.find((c) => c.to === null)
  const showCaution = (cautionCall?.action === 'PIT_NOW' || cautionCall?.action === 'STAY_OUT') && !(open && open.from === keptCaution)
  const showRain = (rainCall?.action === 'BOX_WETS' || rainCall?.action === 'BOX_SLICKS') && !rain.kept
  const box = () => { if (current) edit((p) => boxThisLap(p, current, input.currentLap)) }

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'r') return
    if (!showCaution && !showRain) return
    e.preventDefault()
    box()
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  if (!showCaution && !showRain) return null
  const session = state.field?.session
  const ttl = timeToLine(state.car?.lap_distance_m ?? null, session?.track_length_m ?? null, state.car?.speed_kmh ?? null)
  return (
    <div className="flex flex-col gap-2">
      {showCaution && (
        <Banner tone="flag" icon={<Flag size={20} strokeWidth={1.5} />} title="Safety car : on rentre ce tour ?" primary="Rentrer ce tour" onPrimary={box}
          onKeep={() => setKeptCaution(open?.from ?? null)}>
          {ttl !== null && <p>La ligne est dans ~{mss(ttl)}. Après, l'occasion est passée.</p>}
          {cautionCall!.action === 'PIT_NOW'
            ? <p className="font-mono">Rentrer ce tour : −{seconds(cautionCall!.timeGain, 0)} · Garder {next ? `le tour ${next.startLap}` : 'le plan'} : ± 0 s</p>
            : <p>{cautionCall!.reason}</p>}
        </Banner>
      )}
      {showRain && (
        <Banner tone="rain" icon={<CloudRain size={20} strokeWidth={1.5} />} primary="Rentrer ce tour" onPrimary={box}
          title={rainCall!.action === 'BOX_WETS' ? 'Pluie : pneus pluie ce tour ?' : 'Piste sèche : slicks ce tour ?'}
          onKeep={() => setRain({ action: rainCall?.action, kept: true })}>
          <p>Piste mouillée à {rainCall!.wetness.toFixed(0)} %</p>
        </Banner>
      )}
    </div>
  )
}
