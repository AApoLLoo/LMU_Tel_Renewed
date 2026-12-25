// Setup files, from a garage to another. Nothing goes out unless its driver ticked it.
import { useEffect, useState } from 'react'
import { useAuth } from '../api/useAuth'
import type { Garage, MyGarage, SetupFile } from '../protocol'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { Modal } from '../ui/Modal'

/** The app refuses more. */
const OFFERED_MAX = 20
const LIST = 'max-h-[50vh] overflow-y-auto rounded-[9px] border border-line'
const ROW = 'flex min-h-11 items-center gap-3 border-b border-line px-3 text-sm last:border-b-0'

const text = (e: unknown) => (e instanceof Error ? e.message : String(e))

function Name({ file }: { file: SetupFile }) {
  return <span className="min-w-0 flex-1 truncate" title={`${file.name}, ${file.track}`}><span className="text-fg-1">{file.name}</span> <span className="text-fg-3">{file.track}</span></span>
}

function useFiles<T>(load: () => Promise<T>) {
  const [files, setFiles] = useState<T>()
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    load().then(setFiles, (e) => setError(text(e)))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, when the list opens
  }, [])
  return { files, error, setError }
}

export type Offer = (showSetup: boolean, offered: string[]) => Promise<unknown>

function Choose({ mine, offer, onClose }: { mine: MyGarage; offer: Offer; onClose: () => void }) {
  const { client } = useAuth()
  const { files, error } = useFiles(client.mySetups)
  const [ticked, setTicked] = useState(mine.offered)
  const toggle = (id: string) => setTicked((t) => (t.includes(id) ? t.filter((o) => o !== id) : [...t, id]))
  // Those deleted in the game since are no longer offered.
  const kept = files?.filter((s) => ticked.includes(s.id)).map((s) => s.id) ?? []
  return (
    <Modal title="Proposer des setups" onClose={onClose}>
      {error ? <p role="alert" className="text-sm font-bold text-neg">{error}</p>
        : files === undefined ? <Loading />
        : files === null ? <p className="text-sm text-fg-2">Le Mans Ultimate est introuvable sur ce PC : aucun fichier à proposer.</p>
        : files.length === 0 ? <p className="text-sm text-fg-2">Aucun setup enregistré dans le jeu.</p>
        : (
          <>
            <p className="mb-3 text-sm text-fg-2">Quand ton garage est ouvert, les autres peuvent enregistrer une copie de ceux que tu coches. {OFFERED_MAX} au plus.</p>
            <div className={LIST}>
              {files.map((s) => (
                <label key={s.id} className={`${ROW} cursor-pointer`}>
                  <input type="checkbox" className="size-4" checked={ticked.includes(s.id)} disabled={kept.length >= OFFERED_MAX && !ticked.includes(s.id)} onChange={() => toggle(s.id)} />
                  <Name file={s} />
                </label>
              ))}
            </div>
            <div className="mt-4 flex justify-end gap-3">
              <Button onClick={onClose}>Annuler</Button>
              <Button variant="primary" onClick={() => offer(mine.show_setup, kept).then(onClose)}>Valider</Button>
            </div>
          </>
        )}
    </Modal>
  )
}

/** What I show of my setups, alone. */
export function MySetups({ mine, offer }: { mine: MyGarage; offer: Offer }) {
  const [choosing, setChoosing] = useState(false)
  const n = mine.offered.length
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line pt-3 text-sm">
      <label className="flex min-h-10 cursor-pointer items-center gap-3 text-fg-1">
        <input type="checkbox" className="size-4" checked={mine.show_setup} onChange={() => offer(!mine.show_setup, mine.offered)} />
        Montrer les réglages de ma voiture
      </label>
      <Button onClick={() => setChoosing(true)}>Proposer des setups{n > 0 && ` (${n})`}</Button>
      {mine.level !== 'open' && (mine.show_setup || n > 0) && <span className="text-fg-2">Vus seulement quand ton garage est ouvert.</span>}
      {choosing && <Choose mine={mine} offer={offer} onClose={() => setChoosing(false)} />}
    </div>
  )
}

/** The files another garage offers, to save in my game. */
export function TheirSetups({ garage, onClose }: { garage: Garage; onClose: () => void }) {
  const { client } = useAuth()
  const { files, error, setError } = useFiles(() => client.garageSetups(garage.id))
  // Their names in my game, by id.
  const [saved, setSaved] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const save = async (file: SetupFile) => {
    setBusy(true)
    setError(null)
    try {
      const { name } = await client.saveSetup(garage.id, file)
      setSaved((s) => ({ ...s, [file.id]: name }))
    } catch (e) {
      setError(text(e))
    }
    setBusy(false)
  }
  return (
    <Modal title={`Setups de ${garage.name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-fg-2">Chaque setup s'ajoute à ceux de ton jeu, sans jamais en remplacer un.</p>
      {files === undefined ? !error && <Loading />
        : files.length === 0 ? <p className="text-sm text-fg-2">Plus aucun setup proposé.</p>
        : (
          <ul className={LIST}>
            {files.map((s) => (
              <li key={s.id} className={ROW}>
                <Name file={s} />
                {saved[s.id] !== undefined
                  ? <span role="status" className="max-w-[50%] truncate text-fg-2" title={saved[s.id]}>Enregistré : « {saved[s.id]} »</span>
                  : <Button aria-label={`Enregistrer ${s.name}`} disabled={busy} onClick={() => save(s)}>Enregistrer</Button>}
              </li>
            ))}
          </ul>
        )}
      {error && <p role="alert" className="mt-3 text-sm font-bold text-neg">{error}</p>}
      <div className="mt-4 flex justify-end"><Button onClick={onClose}>Fermer</Button></div>
    </Modal>
  )
}
