// The car ahead and the car behind, and whether the gaps move.
import { CLASS_COLOR, CLASS_LABEL, classKey } from '../../classes'
import { gapTrend } from '../../engine/gapTrend'
import { WAITING } from '../../format'
import type { WallData } from './useWall'

const STABLE = 0.05
const s1 = (v: number) => `${Math.abs(v).toFixed(1)} s`

export function GapsCard({ wall }: { wall: WallData }) {
  const vehicles = wall.state.field!.vehicles
  const me = vehicles.find((v) => v.is_player)
  const pos = me?.position ?? null
  const ahead = pos === null ? undefined : vehicles.find((v) => v.position === pos - 1)
  const behind = pos === null ? undefined : vehicles.find((v) => v.position === pos + 1)
  const front = gapTrend(wall.history.gapsAhead)
  const back = gapTrend(wall.history.gapsBehind)
  const cls = ahead ? classKey(ahead.class) : null
  return (
    <section data-testid="gaps" className="rounded-[14px] border border-line bg-ink-card px-5 py-4">
      {ahead && cls ? (
        <div className="flex justify-between">
          <span className="text-xs text-fg-3">Devant : <span className="rounded px-1 text-[11px] font-medium text-white" style={{ backgroundColor: CLASS_COLOR[cls] }}>{CLASS_LABEL[cls]}</span> {ahead.vehicle}</span>
          <span className="font-mono font-medium">{me?.gap_next_s == null ? WAITING : `+${s1(me.gap_next_s)}`}</span>
        </div>
      ) : <div className="text-xs text-fg-3">Devant : personne, on est en tête</div>}
      {ahead && front && Math.abs(front.perLap) > STABLE && (
        <p className="mt-1 text-fg-2">
          {front.perLap < 0
            ? <>On reprend <b className="font-mono font-medium text-pos">{s1(front.perLap)}</b> par tour{front.contactLaps !== null && ` : contact dans ~${front.contactLaps} tours`}</>
            : <>On perd <b className="font-mono font-medium text-neg">{s1(front.perLap)}</b> par tour</>}
        </p>
      )}
      {behind && (
        <div className="mt-2 text-xs text-fg-3">
          Derrière : {behind.vehicle} à <span className="font-mono">{behind.gap_next_s == null ? WAITING : s1(behind.gap_next_s)}</span>
          {back && (Math.abs(back.perLap) <= STABLE ? ', stable' : back.perLap < 0 ? `, revient de ${s1(back.perLap)} par tour` : `, perd ${s1(back.perLap)} par tour`)}
        </div>
      )}
    </section>
  )
}
