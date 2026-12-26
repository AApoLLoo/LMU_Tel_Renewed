// Résumé: the session being driven, then the races kept: run again, or counted over the year.
import { useCallback, useState } from 'react'
import { useDashboard, type RaceSource } from '../dashboard/context'
import { useAsk } from '../dashboard/useAsk'
import { seasons } from '../engine/season'
import { useLive } from '../live/useLive'
import { Chips } from '../ui/Chips'
import { Failed } from '../ui/Failed'
import { Loading } from '../ui/Loading'
import { PosterDialog } from './recap/PosterDialog'
import { Replay } from './recap/Replay'
import { Season } from './recap/Season'
import { Session } from './recap/Session'

type Part = 'now' | 'replay' | 'season'
const PARTS: { id: Part; label: string }[] = [{ id: 'now', label: 'La séance' }, { id: 'replay', label: 'Revoir' }, { id: 'season', label: 'Saison' }]

function Kept({ races, part, race, onRace, onImage }: { races: RaceSource; part: Exclude<Part, 'now'>; race: string | null; onRace: (id: string) => void; onImage: (id: string) => void }) {
  const live = useLive(useDashboard().store, (s) => s.session?.session_id ?? null)
  const { data, error, again } = useAsk(races.season)
  if (error) return <Failed why="Le serveur n'a pas envoyé tes courses." onRetry={again} />
  if (!data) return <Loading />
  const years = seasons(data, live)
  if (part === 'season') return <Season years={years} onReplay={onRace} onImage={onImage} />
  const all = years.flatMap((y) => y.races)
  const chosen = all.find((r) => r.session_id === race) ?? all[0]
  if (!chosen) return <p className="nmfs-panel max-w-prose p-5 text-fg-2">Aucune course gardée. La prochaine se reverra ici, du départ à l’arrivée.</p>
  return <Replay races={races} all={all} chosen={chosen} onChoose={onRace} onImage={() => onImage(chosen.session_id)} />
}

export default function RecapView() {
  const { races } = useDashboard()
  const [part, setPart] = useState<Part>('now')
  const [race, setRace] = useState<string | null>(null)
  const [image, setImage] = useState<string | null>(null)
  const close = useCallback(() => setImage(null), [])
  if (!races) return <Session />
  const replay = (id: string) => {
    setRace(id)
    setPart('replay')
  }
  return (
    <div className="flex flex-col gap-4">
      <Chips label="Parties du résumé" items={PARTS} value={part} onChange={setPart} />
      {part === 'now' ? <Session onImage={setImage} /> : <Kept races={races} part={part} race={race} onRace={replay} onImage={setImage} />}
      {image !== null && <PosterDialog races={races} sessionId={image} onClose={close} />}
    </div>
  )
}
