// Time left, track time, lap, finish time and where we stand.
import { CLASS_COLOR, CLASS_LABEL, classKey } from '../../classes'
import { clock, trackTime, WAITING } from '../../format'
import { useNow } from '../../useNow'
import type { WallData } from './useWall'

const rank = (n: number) => (n === 1 ? '1ᵉʳ' : `${n}ᵉ`)

export function RaceBlock({ wall }: { wall: WallData }) {
  const now = useNow(30_000)
  const session = wall.state.field!.session
  const me = wall.state.field!.vehicles.find((v) => v.is_player)
  const remaining = session.remaining_s
  const finish = remaining == null ? WAITING : new Date(now + remaining * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  const cls = me ? classKey(me.class) : null
  return (
    <section className="rounded-[14px] border border-line bg-ink-card p-5">
      <div className="text-xs text-fg-3">Reste · {session.track}</div>
      <div className="font-mono text-[44px] font-medium leading-[52px]">{clock(remaining)}</div>
      <div className="mt-3 flex gap-6">
        <div><div className="text-xs text-fg-3">Heure piste</div><div className="font-mono">{trackTime(session.time_of_day_s)}</div></div>
        <div><div className="text-xs text-fg-3">Tour</div><div className="font-mono">{wall.input.currentLap}</div></div>
        <div><div className="text-xs text-fg-3">Arrivée</div><div className="font-mono">{finish}</div></div>
      </div>
      {me?.position != null && cls && (
        <div className="mt-4 flex items-center gap-2">
          <span className="rounded px-1.5 text-xs font-medium text-white" style={{ backgroundColor: CLASS_COLOR[cls] }}>{CLASS_LABEL[cls]}</span>
          <span className="text-lg font-medium">P{me.position}</span>
          {me.class_position != null && <span className="text-fg-2">· {rank(me.class_position)} de la classe</span>}
        </div>
      )}
    </section>
  )
}
