// Direct: what the race engineer reads during the race. The race band above it is in the dashboard shell.
import { useState } from 'react'
import { useDashboard } from '../dashboard/context'
import { duration, seconds } from '../format'
import { useLive } from '../live/useLive'
import { DuelLine } from '../paddock/DuelLine'
import { nudgeLaps } from '../strategy/plan'
import { useStintShortcuts } from '../strategy/useStintShortcuts'
import { Card } from '../ui/Card'
import { TrackMap } from './map/TrackMap'
import { Calls, type Call } from './wall/Calls'
import { DecisionBanner } from './wall/DecisionBanner'
import { FuelCard } from './wall/FuelCard'
import { GapsCard } from './wall/GapsCard'
import { RaceBlock } from './wall/RaceBlock'
import { StaleBanner } from './wall/StaleBanner'
import { Threats } from './wall/Threats'
import { Trends } from './wall/Trends'
import { TyresCard } from './wall/TyresCard'
import { UpcomingStints } from './wall/UpcomingStints'
import type { WallData } from './wall/useWall'
import { useSharedWall } from './wall/WallContext'
import { WhatIf } from './wall/WhatIf'

const TRAFFIC = { CLEAR: 'piste libre', BUSY: 'trafic modéré', TRAFFIC: 'dans le trafic' } as const

function callsOf(w: WallData): Omit<Call, 'at'>[] {
  const out: Omit<Call, 'at'>[] = []
  // Pits closed or lead lap only: nothing to decide yet, the banner comes when the pits open.
  if (w.cautionCall?.action === 'WAIT') out.push({ flag: 'yellow', title: 'Neutralisation', text: w.cautionCall.reason })
  const tl = w.trackLimits
  if (tl && tl.points > 0) {
    out.push({
      flag: tl.level === 'penalty' || tl.level === 'urgent' ? 'red' : 'yellow',
      title: `Limites de piste, ${tl.points} sur ${tl.threshold}`,
      text: tl.level === 'penalty' ? 'Pénalité atteinte' : tl.level === 'urgent' ? 'Encore une sortie et c’est la pénalité' : 'Rester dans les limites',
    })
  }
  const rain = w.rainCall
  if (rain?.action === 'RAIN_SOON') {
    out.push({
      flag: 'rain',
      title: rain.etaLaps !== undefined ? `Pluie dans ~${rain.etaLaps} tours` : `Pluie dans ~${duration(rain.etaSeconds ?? 0)}`,
      text: `${Math.round((rain.rainChance ?? 0) * 100)} % de chances`,
    })
  }
  if (w.tyreShortfall !== null && w.tyreShortfall > 0) {
    out.push({ flag: 'yellow', title: `Pneus : il en manque ${w.tyreShortfall} tours`, text: 'Le plan garde ces pneus plus longtemps qu’ils ne tiennent' })
  }
  const firstLap = w.state.averages.lap_time !== null
  const s = w.data.fuelSaving
  if (firstLap && s) {
    out.push({ flag: 'white', title: 'Un arrêt en moins possible', text: `Économiser ${s.savePct.toFixed(1)} % pour gagner ${seconds(s.timeGain, 0)}` })
  }
  const p = w.data.pitPrediction
  if (firstLap && w.input.sessionMode === 'RACE' && p) {
    out.push({ flag: 'white', title: `Sortie des stands prévue en P${p.predictedPosition}`, text: `${p.predictedClassPosition}ᵉ de la classe, ${TRAFFIC[p.trafficLevel]}` })
  }
  return out
}

const stampKey = (c: Omit<Call, 'at'>) => c.title.replace(/[\d.,~]+/g, '#')

/** Each call keeps the time it first came up; numbers in its title may change without resetting it. */
function useStamped(items: Omit<Call, 'at'>[], now: number): Call[] {
  const [seen, setSeen] = useState({ sig: '', at: {} as Record<string, string> })
  const keys = items.map(stampKey)
  const sig = keys.join('|')
  let at = seen.at
  if (seen.sig !== sig) {
    const time = new Date(now).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    at = Object.fromEntries(keys.map((k) => [k, seen.at[k] ?? time]))
    setSeen({ sig, at })
  }
  return items.map((c, i) => ({ ...c, at: at[keys[i]!]! }))
}

export default function WallView() {
  const { wall, selected, select } = useSharedWall()
  const inSession = useLive(useDashboard().store, (s) => s.session !== null)
  const stint = wall?.data.stints.find((s) => s.id === selected && !s.isDone)
  useStintShortcuts({ nudge: wall && stint ? (d) => wall.edit((p) => nudgeLaps(p, stint, d)) : null, undo: wall?.undo ?? (() => {}) })
  const calls = useStamped(wall ? callsOf(wall) : [], wall?.now ?? 0)
  if (!wall) {
    return (
      <>
        <Card title="Direct"><p className="text-fg-2">En attente des données du bridge : le plan se calcule dès qu'une voiture roule. Tu peux déjà préparer la course dans Stratégie.</p></Card>
        {inSession && <section className="nmfs-panel flex min-h-[28rem] flex-1 p-5"><TrackMap /></section>}
      </>
    )
  }

  const { state } = wall
  return (
    <div className="enter flex flex-col gap-4">
      {wall.planned && <DecisionBanner wall={wall} />}
      {wall.stale && state.lastDataAt !== null
        ? <StaleBanner driver={state.activeDriver} lastDataAt={state.lastDataAt} now={wall.now} />
        : (wall.planned || calls.length > 0) && <Calls items={calls} />}
      <DuelLine />
      <div className={`enter flex flex-col gap-4 transition-opacity duration-300 ${wall.stale ? 'opacity-45' : ''}`}>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem] xl:grid-cols-[minmax(0,1fr)_28rem]">
          <section className="nmfs-panel flex flex-col gap-5 p-5 xl:flex-row">
            <div className="flex flex-col gap-4 xl:w-56 xl:shrink-0">
              <RaceBlock wall={wall} />
              <GapsCard wall={wall} />
            </div>
            <TrackMap />
          </section>
          <WhatIf wall={wall} />
        </div>
        <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-3 lg:max-xl:[&>:last-child]:col-span-2">
          <FuelCard wall={wall} />
          <TyresCard wall={wall} />
          <Threats wall={wall} />
        </div>
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          {wall.planned && <UpcomingStints wall={wall} selected={selected} onSelect={select} />}
          <Trends wall={wall} />
        </div>
      </div>
    </div>
  )
}
