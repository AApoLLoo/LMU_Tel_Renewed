// The best of each corner put together, and where the best lap leaves time.
import { useCallback, useState } from 'react'
import { useDashboard, type TraceSource } from '../../dashboard/context'
import { useAsk } from '../../dashboard/useAsk'
import { IDEAL_LAPS, idealLap } from '../../engine/ideal'
import { lapTime, seconds, sessionName } from '../../format'
import { useLive } from '../../live/useLive'
import { Button } from '../../ui/Button'
import { Failed } from '../../ui/Failed'
import { Loading } from '../../ui/Loading'
import { Stat } from '../../ui/Stat'

/** Less than this is within what a trace can tell. */
const TELLS_S = 0.01
const field = 'min-h-10 min-w-0 rounded-[9px] border border-line bg-ink-bg px-3 text-sm'

export function Ideal({ traces }: { traces: TraceSource }) {
  const { store, me, openLaps } = useDashboard()
  const live = useLive(store, (s) => s.session)?.session_id ?? null
  const driven = useLive(store, (s) => s.laps.length)
  const sessions = useAsk(traces.sessions)
  const listed = sessions.data?.filter((s) => s.laps > 0) ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const [who, setWho] = useState<string | null>(null)
  const current = picked ?? (listed.find((s) => s.id === live) ?? listed[0])?.id ?? null
  // Only the session on track gets new laps.
  const news = current === live ? driven : 0

  const { data, error, again } = useAsk(useCallback(async () => {
    void news
    if (!current) return null
    const valid = (await traces.laps(current)).filter((l) => l.has_samples && !l.invalidated && l.lap_time !== null && l.lap_time > 0).sort((a, b) => a.lap_time! - b.lap_time!)
    const drivers = [...new Set(valid.map((l) => l.driver_name))]
    const driver = drivers.find((d) => d === who) ?? drivers.find((d) => d === me) ?? drivers[0] ?? null
    const best = valid.filter((l) => l.driver_name === driver).slice(0, IDEAL_LAPS)
    const read = await Promise.all(best.map(async (l) => ({ lap: l.lap, lapTime: l.lap_time!, samples: (await traces.lap(current, l.lap)).samples })))
    return { session: current, drivers, driver, laps: read.length, ideal: idealLap(read) }
  }, [traces, current, who, me, news]))
  const shown = data?.session === current ? data : null
  const corners = shown?.ideal?.corners.filter((c) => c.gainS >= TELLS_S).sort((a, b) => b.gainS - a.gainS) ?? []

  return (
    <section className="enter nmfs-panel flex flex-col gap-4 p-5">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">Tour idéal</h2>
        <div className="flex flex-wrap gap-2">
          {shown && shown.drivers.length > 1 && (
            <select aria-label="Pilote" className={field} value={shown.driver ?? ''} onChange={(e) => setWho(e.target.value)}>
              {shown.drivers.map((d) => <option key={d}>{d}</option>)}
            </select>
          )}
          {listed.length > 0 && (
            <select aria-label="Séance" className={field} value={current ?? ''} onChange={(e) => setPicked(e.target.value)}>
              {listed.map((s) => <option key={s.id} value={s.id}>{sessionName(s, live)}</option>)}
            </select>
          )}
        </div>
      </div>
      {sessions.error || error ? <Failed why="Le serveur n'a pas envoyé les tours." onRetry={() => { sessions.again(); again() }} />
        : sessions.data && !current ? <p className="max-w-prose text-fg-2">Aucun tour enregistré. Active « Enregistrer les tours » dans les réglages de l'appli : la télémétrie de chaque tour sert à ce calcul.</p>
        : !shown ? <Loading />
        : !shown.ideal ? <p className="max-w-prose text-fg-2">Il faut au moins deux tours valides avec leur télémétrie dans cette séance.</p>
        : (
          <>
            <div className="flex flex-wrap gap-x-10 gap-y-3">
              <Stat label="Tour idéal" value={lapTime(shown.ideal.idealS)} tone="text-us" />
              <Stat label={`Meilleur tour (${shown.ideal.best})`} value={lapTime(shown.ideal.bestS)} />
              <Stat label="Reste à gagner" value={seconds(shown.ideal.bestS - shown.ideal.idealS, 2)} />
            </div>
            <p className="max-w-prose text-sm text-fg-2">
              Chaque virage au mieux de {shown.laps === IDEAL_LAPS ? `tes ${IDEAL_LAPS} tours valides les plus rapides` : `tes ${shown.laps} tours valides`}, du bout d'une ligne droite au bout de la suivante. Calculé sur la télémétrie, à quelques centièmes près.
            </p>
            {corners.length === 0 ? <p className="text-fg-2">Ton meilleur tour est déjà le plus rapide partout.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-fg-3">
                    <tr>
                      <th className="pb-2 text-left font-normal">Virage</th>
                      <th className="pb-2 pl-4 text-right font-normal">À gagner</th>
                      <th className="pb-2 pl-6 text-left font-normal">Ton meilleur tour, par rapport au plus rapide ici</th>
                      <th><span className="sr-only">Comparer</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {corners.map((c) => (
                      <tr key={c.n} className="border-t border-line">
                        <th scope="row" className="whitespace-nowrap py-2 text-left font-medium">Virage {c.n} <span className="font-normal text-fg-3">à {Math.round(c.apex)} m</span></th>
                        <td className="whitespace-nowrap py-2 pl-4 text-right font-mono text-pos">{seconds(c.gainS, 2)}</td>
                        <td className="py-2 pl-6 text-fg-2">{c.why || 'même pilotage, un peu plus lent'}</td>
                        <td className="py-1 pl-4 text-right">
                          {openLaps && (
                            <Button variant="ghost" className="whitespace-nowrap px-3" aria-label={`Comparer le virage ${c.n} avec le tour ${c.lap}`}
                              onClick={() => openLaps({ lap: { session: shown.session, lap: shown.ideal!.best }, reference: { session: shown.session, lap: c.lap } })}>
                              Voir le tour {c.lap}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
    </section>
  )
}
