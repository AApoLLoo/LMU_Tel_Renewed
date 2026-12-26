// A year of driving: hours, results, and the points between friends of the Paddock.
import { Clapperboard, Image } from 'lucide-react'
import { useEffect, useState } from 'react'
import { carClass } from '../../classes'
import { useDashboard } from '../../dashboard/context'
import { friendPoints, type Friend, type Year } from '../../engine/season'
import { dateText, duration, lapTime, WAITING } from '../../format'
import type { GhostList, SeasonSession } from '../../protocol'
import { Card } from '../../ui/Card'
import { Chips } from '../../ui/Chips'
import { Stat } from '../../ui/Stat'
import { ended } from './ended'

const count = (n: number, one: string) => `${n} ${one}${n > 1 ? 's' : ''}`

function Races({ year, races, onReplay, onImage }: { year: number; races: SeasonSession[]; onReplay: (id: string) => void; onImage: (id: string) => void }) {
  const action = 'inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-sm text-fg-2 hover:bg-ink-hover hover:text-fg-1'
  return (
    <Card title="Courses">
      <div className="overflow-x-auto">
        <table aria-label={`Courses de ${year}`} className="w-full min-w-[44rem] text-sm">
          <thead className="text-left text-xs text-fg-3">
            <tr><th className="pb-2 font-normal">Date</th><th className="pb-2 font-normal">Circuit</th><th className="pb-2 font-normal">Résultat</th><th className="pb-2 text-right font-normal">Tours</th><th className="pb-2 pr-4 text-right font-normal">Meilleur tour</th><th /></tr>
          </thead>
          <tbody>
            {races.map((r) => {
              const cls = r.result && carClass(r.result.class)
              return (
                <tr key={r.session_id} className="border-t border-line">
                  <td className="py-1.5 pr-4 font-mono text-fg-2">{dateText(r.started_at_ms)}</td>
                  <th scope="row" className="py-1.5 pr-4 text-left font-medium">{r.track}</th>
                  <td className="py-1.5 pr-4">
                    <span className="flex items-center gap-2">
                      {cls && <span className="rounded px-1 text-xs font-bold text-black" style={{ backgroundColor: cls.color }}>{cls.label}</span>}
                      <span className={r.result ? '' : 'text-fg-3'}>{ended(r)}</span>
                    </span>
                  </td>
                  <td className="py-1.5 pr-4 text-right font-mono">{r.result?.laps ?? r.drivers.reduce((a, d) => a + d.laps, 0)}</td>
                  <td className="py-1.5 pr-4 text-right font-mono">{lapTime(r.best_lap_s)}</td>
                  <td className="py-1 text-right">
                    <button type="button" className={action} aria-label={`Revoir ${r.track}`} onClick={() => onReplay(r.session_id)}><Clapperboard size={16} strokeWidth={1.75} aria-hidden />Revoir</button>
                    <button type="button" className={action} aria-label={`Image de ${r.track}`} onClick={() => onImage(r.session_id)}><Image size={16} strokeWidth={1.75} aria-hidden />Image</button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function Friends({ friends }: { friends: Friend[] }) {
  return (
    <Card title="Points entre amis">
      <ol aria-label="Points entre amis">
        {friends.map((f, i) => (
          <li key={f.pc} className="flex items-baseline gap-3 border-b border-line py-2 text-sm last:border-0">
            <span className="w-6 text-right font-mono text-fg-3">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
            <span className="text-fg-3">{count(f.wins, 'défi')} gagné{f.wins > 1 ? 's' : ''}</span>
            <span className="w-20 text-right font-mono">{count(f.points, 'point')}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 max-w-prose text-xs text-fg-3">Un point par ami battu à chaque défi du Paddock. Les tours retirés ne comptent plus.</p>
    </Card>
  )
}

export function Season({ years, onReplay, onImage }: { years: Year[]; onReplay: (id: string) => void; onImage: (id: string) => void }) {
  const { ghosts } = useDashboard()
  const [chosen, setChosen] = useState<number | null>(null)
  const [laps, setLaps] = useState<GhostList | null>(null)
  useEffect(() => {
    let on = true
    // Without a Paddock there is nothing to count, and nothing to say.
    ghosts?.().then((all) => on && setLaps(all)).catch(() => {})
    return () => { on = false }
  }, [ghosts])
  const year = years.find((y) => y.year === chosen) ?? years[0]
  if (!year) return <p className="nmfs-panel max-w-prose p-5 text-fg-2">Aucune séance gardée. Roule, et ton année se compte ici.</p>
  const friends = laps ? friendPoints(laps, year.year) : []
  return (
    <div className="enter flex flex-col gap-4">
      <section className="nmfs-panel flex flex-wrap items-end justify-between gap-x-10 gap-y-6 p-6">
        <h2 className="text-6xl font-bold italic leading-none">{year.year}</h2>
        <div className="grid grid-cols-2 gap-x-10 gap-y-3 sm:grid-cols-4">
          <Stat label="Au volant" value={duration(year.drivenS)} />
          <Stat label="Courses finies" value={year.started ? `${year.finished} sur ${year.started}` : WAITING} />
          <Stat label="Podiums de classe" value={String(year.podiums)} />
          <Stat label="Victoires de classe" value={String(year.wins)} />
        </div>
        <Chips label="Année" items={years.map((y) => ({ id: String(y.year), label: String(y.year) }))} value={String(year.year)} onChange={(y) => setChosen(Number(y))} />
        {(year.unknown > 0 || year.drivers.length > 1) && (
          <div className="w-full text-sm text-fg-2">
            {year.drivers.length > 1 && <p>Au volant : {year.drivers.map((d) => `${d.driver} ${duration(d.drivenS)}`).join(' · ')}</p>}
            {year.unknown > 0 && <p>{count(year.unknown, 'course')} sans résultat gardé : quittée avant la fin, ou courue avant la version 0.2.0.</p>}
          </div>
        )}
      </section>
      {year.races.length > 0 && <Races year={year.year} races={year.races} onReplay={onReplay} onImage={onImage} />}
      {friends.length > 0 && <Friends friends={friends} />}
    </div>
  )
}
