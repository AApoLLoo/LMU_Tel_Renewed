// Where we stand, beside the circuit: position, lap, finish time. The time left is on the race band.
import { carClass } from '../../classes'
import { trackTime, WAITING } from '../../format'
import { useLastChange } from '../../ui/motion'
import { PlaceChange } from '../../ui/PlaceChange'
import { useNow } from '../../useNow'
import type { WallData } from './useWall'

const rank = (n: number) => (n === 1 ? '1ᵉʳ' : `${n}ᵉ`)

export function RaceBlock({ wall }: { wall: WallData }) {
  const now = useNow(30_000)
  const session = wall.state.field!.session
  const me = wall.state.field!.vehicles.find((v) => v.is_player)
  const place = useLastChange(me?.position ?? null)
  const remaining = session.remaining_s
  const finish = remaining == null ? WAITING : new Date(now + remaining * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  const cls = me ? carClass(me.class) : null
  const rows = [['Tour', wall.input.currentLap], ['Heure piste', trackTime(session.time_of_day_s)], ['Arrivée', finish]] as const
  return (
    <section>
      <h2 className="text-sm text-fg-2">{session.track}</h2>
      <div className="flex items-center gap-3 text-7xl font-bold italic leading-none">
        {me?.position == null ? WAITING : `P${me.position}`}
        <span className="text-2xl"><PlaceChange was={place} now={me?.position ?? null} /></span>
      </div>
      {cls && (
        <div className="mt-2 flex items-center gap-2">
          <span className="rounded px-1.5 text-xs font-medium text-fg-1" style={{ backgroundColor: cls.color }}>{cls.label}</span>
          {me!.class_position != null && <span className="text-fg-2">{rank(me!.class_position)} de la classe</span>}
        </div>
      )}
      <dl className="mt-4 space-y-1 text-sm">
        {rows.map(([label, v]) => <div key={label} className="flex justify-between"><dt className="text-fg-3">{label}</dt><dd className="font-mono">{v}</dd></div>)}
      </dl>
    </section>
  )
}
