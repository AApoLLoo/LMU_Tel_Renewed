// The race on one picture, drawn here: nothing leaves this PC unless it is copied or kept.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useDashboard, type RaceSource } from '../../dashboard/context'
import { saveFile } from '../../dashboard/saveFile'
import { useAsk } from '../../dashboard/useAsk'
import { fileName } from '../../engine/lapFile'
import { posterOf, type Poster } from '../../engine/poster'
import { Button } from '../../ui/Button'
import { Failed } from '../../ui/Failed'
import { Loading } from '../../ui/Loading'
import { Modal } from '../../ui/Modal'
import { drawPoster, SIZE } from './draw'

const pngOf = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('image vide'))), 'image/png'))

function Picture({ poster, onClose }: { poster: Poster; onClose: () => void }) {
  const { keepFile } = useDashboard()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [said, setSaid] = useState<string | null>(null)
  useEffect(() => void drawPoster(canvas.current!, poster), [poster])

  const copy = async () => {
    try {
      // Given as a promise: the browser asks for it right after the click.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngOf(canvas.current!) })])
      setSaid('Image copiée. Colle-la dans Discord avec Ctrl + V.')
    } catch {
      setSaid('Copie refusée : enregistre l’image, puis glisse-la dans Discord.')
    }
  }
  const save = async () => {
    try {
      setSaid(await saveFile(keepFile, `${fileName('NMFS', poster.track, poster.date)}.png`, await pngOf(canvas.current!)))
    } catch (e) {
      setSaid(`Pas enregistrée : ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const told = [poster.track, poster.date, `${poster.place}, ${poster.where}`, `${poster.laps} tours`, `arrêts : ${poster.stops}`, poster.best && `meilleur tour ${poster.best.time} par ${poster.best.driver}`]
  return (
    <>
      <canvas ref={canvas} width={SIZE.w} height={SIZE.h} role="img" aria-label={told.filter(Boolean).join(', ')} className="h-auto w-full rounded-lg border border-line" />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => void copy()}>Copier l’image</Button>
        <Button onClick={() => void save()}>Enregistrer</Button>
        <Button variant="ghost" onClick={onClose}>Fermer</Button>
        <p role="status" className="min-w-0 flex-1 text-sm text-fg-2">{said}</p>
      </div>
    </>
  )
}

export function PosterDialog({ races, sessionId, onClose }: { races: RaceSource; sessionId: string; onClose: () => void }) {
  const { members } = useDashboard()
  const { data, error, again } = useAsk(useCallback(() => races.load(sessionId).then((r) => posterOf(r, members)), [races, sessionId, members]))
  return (
    <Modal wide title="Image à partager" onClose={onClose}>
      {error ? <Failed why="Le serveur n'a pas envoyé cette course." onRetry={again} /> : data ? <Picture poster={data} onClose={onClose} /> : <Loading />}
    </Modal>
  )
}
