import { verdict } from '../engine/sealed'
import type { Seal, SealedPlan } from '../protocol'

const list = new Intl.ListFormat('fr')

function Line({ name, stops, laps, total, tone }: { name: string; stops: number[]; laps: number; total: number; tone: string }) {
  const said = stops.length ? `arrêt${stops.length > 1 ? 's' : ''} au${stops.length > 1 ? 'x' : ''} tour${stops.length > 1 ? 's' : ''} ${list.format(stops.map(String))}` : 'aucun arrêt'
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="w-12 shrink-0 text-fg-3">{name}</span>
      <span role="img" aria-label={`${name === 'prévu' ? 'Prévu' : 'Fait'} : ${said}, sur ${laps} tours`} className="relative h-5 min-w-0 flex-1">
        <span className={`absolute left-0 top-1/2 h-0.5 -translate-y-1/2 ${tone}`} style={{ width: `${(laps / total) * 100}%` }} />
        {stops.map((lap) => <span key={lap} title={`Tour ${lap}`} className={`absolute top-0 h-5 w-1 -translate-x-1/2 rounded-sm ${tone}`} style={{ left: `${(lap / total) * 100}%` }} />)}
      </span>
      <span className="w-20 shrink-0 text-right tabular-nums text-fg-2">{laps} tours</span>
    </div>
  )
}

/** An opened plan over what was done of it. */
export function PlanLines({ seal, plan }: { seal: Seal; plan: SealedPlan }) {
  const total = Math.max(plan.laps, seal.laps, 1)
  return (
    <div className="flex flex-col gap-1">
      <Line name="prévu" stops={plan.stops} laps={plan.laps} total={total} tone="bg-fg-3" />
      <Line name="fait" stops={seal.stops} laps={seal.laps} total={total} tone="bg-fg-1" />
      <p className="mt-1 text-sm text-fg-1">{verdict(seal)}</p>
    </div>
  )
}
