// The strategies kept on this PC, whatever the race: the one on screen joins them under a name, any of them takes its place.
import { useEffect, useState } from 'react'
import type { SavedSource, SavedStrategy } from '../../dashboard/context'
import { Button } from '../../ui/Button'
import { TextField } from '../../ui/Field'
import { Modal } from '../../ui/Modal'

const reason = (e: unknown) => (e instanceof Error ? e.message : 'Erreur inconnue')

export function SavedStrategies({ source, current, live, onLoad, onClose }: {
  source: SavedSource
  /** What is on screen. */
  current: Pick<SavedStrategy, 'track' | 'plan'>
  live: boolean
  onLoad: (plan: unknown) => void
  onClose: () => void
}) {
  const [all, setAll] = useState<SavedStrategy[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)

  useEffect(() => {
    source.list().then(setAll, (e: unknown) => setFailed(reason(e)))
  }, [source])

  const change = async (answer: Promise<SavedStrategy[]>) => {
    try {
      setAll(await answer)
      setFailed(null)
      return true
    } catch (e) {
      setFailed(reason(e))
      return false
    }
  }
  const save = async () => {
    setReplacing(false)
    if (await change(source.save({ name: name.trim(), ...current }))) setName('')
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (all?.some((s) => s.name === name.trim())) setReplacing(true)
    else void save()
  }

  return (
    <Modal title="Mes stratégies" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <p className="text-sm text-fg-2">Garde la stratégie à l’écran sur ce PC : réglages, relais, notes et variantes.</p>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
          <TextField label="Nom" placeholder="Le Mans 24 h" maxLength={60} value={name} onChange={(e) => { setName(e.target.value); setReplacing(false) }} />
          <Button type="submit" disabled={!name.trim() || !all}>Enregistrer</Button>
        </div>
        {replacing && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span role="status" className="min-w-0 break-words text-flag">« {name.trim()} » existe déjà.</span>
            <Button variant="danger" onClick={() => void save()}>Remplacer</Button>
          </div>
        )}
      </form>
      {failed && <p role="alert" className="mt-3 text-sm text-neg">{failed}</p>}
      {all?.length === 0 && <p className="mt-5 text-sm text-fg-3">Aucune stratégie enregistrée pour l’instant.</p>}
      {all && all.length > 0 && (
        <>
          <ul className="-mr-2 mt-5 flex max-h-[45vh] flex-col gap-1 overflow-y-auto border-t border-line pr-2 pt-3">
            {all.map((s) => (
              <li key={s.name} aria-label={s.name} className="flex items-center gap-2 py-1">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium">{s.name}</p>
                  <p className="text-sm text-fg-3">{removing === s.name ? 'Supprimer pour de bon ?' : [s.track, new Date(s.saved_at_ms).toLocaleDateString('fr-FR')].filter(Boolean).join(' · ')}</p>
                </div>
                {removing === s.name ? (
                  <>
                    <Button variant="ghost" className="px-3" onClick={() => setRemoving(null)}>Garder</Button>
                    <Button variant="danger" className="px-3" onClick={() => { setRemoving(null); void change(source.remove(s.name)) }}>Supprimer</Button>
                  </>
                ) : (
                  <>
                    <Button className="px-3" aria-label={`Charger ${s.name}`} onClick={() => { onLoad(s.plan); onClose() }}>Charger</Button>
                    <Button variant="ghost" className="w-10 px-0 text-fg-3" aria-label={`Supprimer ${s.name}`} onClick={() => setRemoving(s.name)}>✕</Button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-fg-3">
            Charger remplace la stratégie à l’écran, Ctrl + Z la ramène.{live && ' En course, les réglages et les relais déjà faits ne changent pas.'}
          </p>
        </>
      )}
    </Modal>
  )
}
