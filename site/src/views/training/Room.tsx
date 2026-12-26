// What the sessions kept on this PC weigh, and how to get room back.
import { useState } from 'react'
import { useDashboard, type StorageSource } from '../../dashboard/context'
import { useAsk } from '../../dashboard/useAsk'
import { bytes, dateText, SESSION_KIND } from '../../format'
import { useLive } from '../../live/useLive'
import type { Storage } from '../../protocol'
import { Button } from '../../ui/Button'
import { Failed } from '../../ui/Failed'
import { Loading } from '../../ui/Loading'
import { Modal } from '../../ui/Modal'

type Asked = { title: string; text: string; verb: string; act: () => Promise<Storage> }

/** The start of the day, `months` ago. */
const ago = (months: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() - months, d.getDate()).getTime() }

export function Room({ storage }: { storage: StorageSource }) {
  const live = useLive(useDashboard().store, (s) => s.session)?.session_id ?? null
  const { data, error, setData, again } = useAsk(storage.read)
  const [months, setMonths] = useState(3)
  const [asked, setAsked] = useState<Asked | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const before = ago(months)
  const old = (data?.sessions ?? []).filter((s) => s.started_at_ms < before && s.laps > 1)

  const go = async () => {
    setBusy(true)
    setFailed(null)
    try {
      setData(await asked!.act())
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e))
      again()
    }
    setBusy(false)
    setAsked(null)
  }

  return (
    <section className="enter nmfs-panel flex flex-col gap-4 p-5">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">Mes données {data && <span className="ml-2 font-mono text-fg-2">{bytes(data.file_bytes)}</span>}</h2>
        {data && data.sessions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2 text-fg-2">
              Alléger les séances de plus de
              <select aria-label="Âge des séances à alléger" className="min-h-10 rounded-[9px] border border-line bg-ink-bg px-3 text-fg-1" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                {[1, 3, 6].map((m) => <option key={m} value={m}>{m} mois</option>)}
              </select>
            </label>
            <Button disabled={!old.length} title={old.length ? undefined : 'Aucune séance à alléger'} onClick={() => setAsked({
              title: `Alléger ${old.length} séance${old.length > 1 ? 's' : ''} ?`, verb: 'Alléger', act: () => storage.trim(before),
              text: `La télémétrie des séances d'avant le ${dateText(before)} s'efface, sauf celle du meilleur tour valide de chacune. Les temps, les relais et les réglages restent. Cela ne se défait pas.`,
            })}>Alléger</Button>
          </div>
        )}
      </div>
      {failed && <p role="alert" className="text-sm text-neg">Pas fait : {failed}</p>}
      {error ? <Failed why="Le serveur n'a pas répondu." onRetry={again} />
        : !data ? <Loading />
        : !data.sessions.length ? <p className="text-fg-2">Aucune séance enregistrée.</p>
        : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-fg-3">
                <tr>
                  <th className="pb-2 text-left font-normal">Séance</th>
                  <th className="pb-2 pl-4 text-right font-normal">Tours avec télémétrie</th>
                  <th className="pb-2 pl-4 text-right font-normal">Poids</th>
                  <th><span className="sr-only">Effacer</span></th>
                </tr>
              </thead>
              <tbody>
                {data.sessions.map((s) => {
                  const name = `${SESSION_KIND[s.kind] ?? s.kind}, ${s.track}, ${dateText(s.started_at_ms)}`
                  return (
                    <tr key={s.id} className="border-t border-line">
                      <th scope="row" className="py-1 text-left font-normal"><span className="font-medium">{s.track}</span> <span className="text-fg-2">{SESSION_KIND[s.kind] ?? s.kind}, {dateText(s.started_at_ms)}</span></th>
                      <td className="py-1 pl-4 text-right font-mono">{s.laps}</td>
                      <td className="whitespace-nowrap py-1 pl-4 text-right font-mono">{bytes(s.bytes)}</td>
                      <td className="py-1 pl-4 text-right">
                        {s.id === live ? <span className="text-fg-3">en cours</span> : (
                          <Button variant="ghost" className="px-3" aria-label={`Effacer ${name}`} onClick={() => setAsked({
                            title: 'Effacer cette séance ?', verb: 'Effacer', act: () => storage.remove(s.id),
                            text: `${name} : ses tours, ses séries, ses notes et sa télémétrie s'effacent de ce PC. Cela ne se défait pas.`,
                          })}>Effacer</Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      {asked && (
        <Modal title={asked.title} onClose={() => !busy && setAsked(null)}>
          <p className="text-sm text-fg-2">{asked.text}</p>
          <div className="mt-5 flex justify-end gap-3">
            <Button disabled={busy} onClick={() => setAsked(null)}>Annuler</Button>
            <Button variant="danger" disabled={busy} onClick={() => void go()}>{busy ? 'En cours…' : asked.verb}</Button>
          </div>
        </Modal>
      )}
    </section>
  )
}
