// Every setup driven, with its circuit, its weather and its times: which one was the fastest here?
import { useCallback, useState } from 'react'
import type { GameSource } from '../../dashboard/context'
import { useAsk } from '../../dashboard/useAsk'
import { library, type KnownSetup } from '../../engine/library'
import { setupDiff } from '../../engine/setup'
import { dateText, lapTime } from '../../format'
import type { DrivenRun } from '../../protocol'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Failed } from '../../ui/Failed'
import { Loading } from '../../ui/Loading'

const WEATHER = { dry: 'piste sèche', wet: 'piste mouillée' }
const title = (s: KnownSetup) => s.name ?? `Setup du ${dateText(s.at_ms)}`

function Differences({ a, b }: { a: KnownSetup; b: KnownSetup }) {
  const changes = setupDiff(a.setup, b.setup)
  return (
    <section className="nmfs-panel flex flex-col gap-3 p-5">
      <h2 className="font-medium">Ce qui change</h2>
      {a.car !== b.car && <p className="text-sm text-flag">Ce ne sont pas les mêmes voitures : leurs réglages ne se comparent pas vraiment.</p>}
      {!changes.length ? <p className="text-fg-2">Les mêmes réglages.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full max-w-3xl text-sm">
            <thead><tr className="text-right text-fg-2"><td />{[a, b].map((s) => <th key={s.id} className="max-w-48 truncate pb-2 pl-4 font-medium">{title(s)}</th>)}</tr></thead>
            <tbody>
              {changes.map((c) => (
                <tr key={c.key} className="border-t border-line text-right">
                  <th scope="row" className="py-2 text-left font-normal text-fg-2">{c.label}</th>
                  <td className="py-2 pl-4 font-mono">{c.a}</td>
                  <td className="py-2 pl-4 font-mono">{c.b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function Library({ driven, game, onMake }: { driven: () => Promise<DrivenRun[]>; game?: GameSource; onMake?: (s: KnownSetup) => void }) {
  // Without the game's files, the setups only lack their names.
  const { data, error, again } = useAsk(useCallback(async () => {
    const [runs, files] = await Promise.all([driven(), game?.read().catch(() => null)])
    return library(runs, files?.files ?? [])
  }, [driven, game]))
  const [where, setWhere] = useState<string | null>(null)
  const [ticked, setTicked] = useState<string[]>([])
  // The circuit last driven first.
  const tracks = [...new Set([...(data ?? [])].sort((a, b) => b.at_ms - a.at_ms).map((s) => s.track))]
  const track = tracks.find((t) => t === where) ?? tracks[0]
  const here = (data ?? []).filter((s) => s.track === track)
  const [a, b] = here.filter((s) => ticked.includes(s.id))
  const tick = (id: string) => setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t.filter((x) => here.some((s) => s.id === x)), id].slice(-2)))

  return (
    <div className="enter flex flex-col gap-4">
      <section className="nmfs-panel flex flex-col gap-4 p-5">
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
          <h2 className="font-medium">Mes setups</h2>
          {tracks.length > 0 && (
            <select aria-label="Circuit" className="min-h-10 min-w-0 max-w-full rounded-[9px] border border-line bg-ink-bg px-3 text-sm" value={track} onChange={(e) => setWhere(e.target.value)}>
              {tracks.map((t) => <option key={t}>{t}</option>)}
            </select>
          )}
        </div>
        {error ? <Failed why="Le serveur n'a pas envoyé tes setups." onRetry={again} />
          : !data ? <Loading />
          : !here.length ? <p className="max-w-prose text-fg-2">Aucun setup pour l'instant. Chaque sortie des stands avec un tour valide garde le sien ici, avec ses temps.</p>
          : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-fg-3">
                    <tr>
                      <th><span className="sr-only">Comparer</span></th>
                      <th className="pb-2 pl-2 text-left font-normal">Setup</th>
                      <th className="pb-2 pl-4 text-right font-normal">Meilleur tour</th>
                      <th className="pb-2 pl-4 text-right font-normal">Rythme</th>
                      <th className="pb-2 pl-4 text-right font-normal">Tours propres</th>
                      <th><span className="sr-only">Fichier</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {here.map((s) => (
                      <tr key={s.id} aria-label={title(s)} className="border-t border-line">
                        <td className="w-10"><label className="flex size-10 items-center justify-center"><input type="checkbox" className="size-4" aria-label={`Comparer ${title(s)}`} checked={ticked.includes(s.id)} onChange={() => tick(s.id)} /></label></td>
                        <td className="min-w-56 py-2 pl-2">
                          <span className="font-medium">{title(s)}</span> <Badge>{s.class}</Badge>
                          <span className="block text-fg-2">{[s.car, s.weather && WEATHER[s.weather], dateText(s.at_ms)].filter(Boolean).join(' · ')}</span>
                        </td>
                        <td className="py-2 pl-4 text-right font-mono text-fg-1">{lapTime(s.bestS)}</td>
                        <td className="py-2 pl-4 text-right font-mono">{lapTime(s.medianS)}</td>
                        <td className="py-2 pl-4 text-right font-mono">{s.laps}</td>
                        <td className="whitespace-nowrap py-1 pl-4 text-right">
                          {s.file ? <span className="text-fg-3">dans le jeu</span> : onMake && <Button variant="ghost" className="px-3" aria-label={`Faire un fichier de ${title(s)}`} onClick={() => onMake(s)}>En faire un fichier</Button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-sm text-fg-3">Du plus rapide au plus lent. Coche deux setups pour voir ce qui les sépare. L'essence, l'énergie et les gommes n'en font pas partie : tu les choisis à chaque sortie.</p>
            </>
          )}
      </section>
      {a && b && <Differences a={a} b={b} />}
    </div>
  )
}
