// Who has the key of the Paddock: take it back from someone, or change it for everybody.
import { useState } from 'react'
import { useAuth } from '../api/useAuth'
import { momentText } from '../format'
import type { PaddockPc, PaddockState } from '../protocol'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'

/** `out`: nobody, or the one who leaves. */
function NewCode({ out, change, onClose }: { out: PaddockPc | null; change: () => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Modal title={out ? `Retirer ${out.name} ?` : 'Changer le code ?'} onClose={onClose}>
      <p className="text-sm text-fg-2">{out ? `${out.name} ne verra plus aucun garage, et son code ne marchera plus. Pour revenir, il lui faudra le nouveau.` : "L'ancien code ne fera plus entrer personne."}</p>
      <p className="mt-2 text-sm text-fg-2">{out ? 'Les autres' : 'Ceux qui sont déjà là'} reçoivent le nouveau code tout seuls, même s'ils ouvrent leur appli plus tard.</p>
      <div className="mt-4 flex justify-end gap-3">
        <Button onClick={onClose}>Annuler</Button>
        <Button variant={out ? 'danger' : 'primary'} disabled={busy} onClick={async () => {
          setBusy(true)
          await change()
          onClose()
        }}>{out ? 'Retirer' : 'Changer le code'}</Button>
      </div>
    </Modal>
  )
}

export function Members({ people, now, run, onClose }: { people: PaddockPc[]; now: number; run: (action: () => Promise<PaddockState>) => Promise<boolean>; onClose: () => void }) {
  const { client } = useAuth()
  // Undefined: not asked. Null: the code changes, and everybody stays.
  const [out, setOut] = useState<PaddockPc | null>()
  if (out !== undefined) return <NewCode out={out} change={() => run(() => client.newPaddockCode(out?.id ?? null))} onClose={onClose} />
  return (
    <Modal title="Membres du Paddock" onClose={onClose}>
      {people.length ? (
        <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto">
          {people.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-4 rounded-[9px] bg-ink-raised px-4 py-2">
              <span className="min-w-0"><span className="block truncate font-medium text-fg-1">{p.name}</span><span className="block text-sm text-fg-2">{p.here ? 'Ici' : `Vu ${momentText(p.seen_ms, now)}`}</span></span>
              <Button variant="ghost" aria-label={`Retirer ${p.name}`} onClick={() => setOut(p)}>Retirer</Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-fg-2">Personne d'autre pour l'instant.</p>}
      <p className="mt-4 text-sm text-fg-2">Le code est tombé dans de mauvaises mains ? Change-le : l'ancien ne fera plus entrer personne.</p>
      <Button className="mt-2" onClick={() => setOut(null)}>Changer le code</Button>
    </Modal>
  )
}
