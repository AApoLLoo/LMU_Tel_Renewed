// Muret: what the race engineer reads during the race.
import { useState } from 'react'
import { duration, seconds } from '../format'
import { useStintShortcuts } from '../strategy/useStintShortcuts'
import { Card } from '../ui/Card'
import { Calls, type Call } from './wall/Calls'
import { DecisionBanner } from './wall/DecisionBanner'
import { FuelCard } from './wall/FuelCard'
import { GapsCard } from './wall/GapsCard'
import { RaceBlock } from './wall/RaceBlock'
import { RaceStrip } from './wall/RaceStrip'
import { StaleBanner } from './wall/StaleBanner'
import { Threats } from './wall/Threats'
import { Trends } from './wall/Trends'
import { TyresCard } from './wall/TyresCard'
import { UpcomingStints } from './wall/UpcomingStints'
import { useWall, type WallData } from './wall/useWall'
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
  const wall = useWall()
  const [selected, setSelected] = useState<number | null>(null)
  useStintShortcuts({ stints: wall?.data.stints, selected, edit: wall?.edit ?? (() => {}), undo: wall?.undo ?? (() => {}) })
  const calls = useStamped(wall ? callsOf(wall) : [], wall?.now ?? 0)
  if (!wall) {
    return <Card title="Muret"><p className="text-fg-2">En attente des données du bridge : le plan se calcule dès qu'une voiture roule.</p></Card>
  }

  const { state } = wall
  return (
    <div className="flex flex-col gap-4">
      <DecisionBanner wall={wall} />
      {wall.stale && state.lastDataAt !== null
        ? <StaleBanner driver={state.activeDriver} lastDataAt={state.lastDataAt} now={wall.now} />
        : <Calls items={calls} />}
      <div className={`flex flex-col gap-4 ${wall.stale ? 'opacity-45' : ''}`}>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)]">
          <RaceBlock wall={wall} />
          <WhatIf wall={wall} />
          <FuelCard wall={wall} />
        </div>
        <RaceStrip wall={wall} selected={selected} onSelect={setSelected} />
        <div className="grid gap-4 lg:grid-cols-3">
          <Threats wall={wall} />
          <div className="flex flex-col gap-4">
            <GapsCard wall={wall} />
            <Trends wall={wall} />
          </div>
          <TyresCard wall={wall} />
        </div>
        <UpcomingStints wall={wall} selected={selected} onSelect={setSelected} />
      </div>
    </div>
  )
}
