// Entraînement: what was driven, looked at in four ways.
import { useState } from 'react'
import { useDashboard } from '../dashboard/context'
import { Chips } from '../ui/Chips'
import { Ideal } from './training/Ideal'
import { Progress } from './training/Progress'
import { Room } from './training/Room'
import { Runs } from './training/Runs'

export default function TrainingView() {
  const { traces, driven, storage } = useDashboard()
  const [part, setPart] = useState('runs')
  const parts = [
    { id: 'runs', label: 'Séries', view: <Runs /> },
    ...(traces ? [{ id: 'ideal', label: 'Tour idéal', view: <Ideal traces={traces} /> }] : []),
    ...(driven ? [{ id: 'progress', label: 'Progrès', view: <Progress driven={driven} /> }] : []),
    ...(storage ? [{ id: 'room', label: 'Mes données', view: <Room storage={storage} /> }] : []),
  ]
  return (
    <div className="flex flex-col gap-4">
      <Chips label="Parties de l'entraînement" items={parts} value={part} onChange={setPart} />
      {parts.find((p) => p.id === part)?.view}
    </div>
  )
}
