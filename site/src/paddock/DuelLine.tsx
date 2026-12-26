// In the Direct tab: the garages of the Paddock that race against us, and how far they are.
import { Link } from 'react-router-dom'
import { useDashboard } from '../dashboard/context'
import { useLive } from '../live/useLive'
import { isSolo } from '../solo'
import { apart, readDuel, rivalOf } from './duel'
import { usePaddock } from './usePaddock'

const NONE = { laps: [], stops: [] }

function Lines() {
  const { state } = usePaddock()
  const field = useLive(useDashboard().store, (s) => s.field)
  const duels = (state?.paddock?.garages ?? []).flatMap((g) => {
    const rival = rivalOf(g.live, field)
    const reading = rival?.sameClass && field ? readDuel(field, NONE, rival.v.id) : null
    return reading ? [{ g, reading }] : []
  })
  return duels.map(({ g, reading }) => (
    <Link key={g.id} to={`/paddock/duel/${encodeURIComponent(g.id)}`} className="nmfs-panel flex items-center justify-between gap-4 px-5 py-3 text-sm hover:bg-ink-raised">
      <span><b className="font-semibold text-fg-1">Duel avec {g.name}</b> : <span className="font-mono">{apart(reading)}</span></span>
      <span aria-hidden className="text-fg-2">Voir</span>
    </Link>
  ))
}

/** In the app only, and never in a visit: their race is not mine. */
export function DuelLine() {
  const { readOnly } = useDashboard()
  return isSolo() && !readOnly ? <Lines /> : null
}
