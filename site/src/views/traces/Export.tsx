// The lap on screen, as a file for another program.
import { useState } from 'react'
import { useDashboard, type LapRef } from '../../dashboard/context'
import { saveFile } from '../../dashboard/saveFile'
import { fileName, lapCsv, lapMotec } from '../../engine/lapFile'
import { lapTime } from '../../format'
import { Button } from '../../ui/Button'

export function Export({ lap, track, at_ms }: { lap: LapRef; track: string; at_ms: number }) {
  const { traces, training, keepFile } = useDashboard()
  const [said, setSaid] = useState<string | null>(null)
  const save = async (kind: 'csv' | 'ld') => {
    try {
      const read = await traces!.lap(lap.session, lap.lap)
      const name = `${fileName(track, `tour ${lap.lap}`, lapTime(read.lap_time))}.${kind}`
      if (kind === 'csv') return setSaid(await saveFile(keepFile, name, new Blob([lapCsv(read)], { type: 'text/csv' })))
      // The car is only a label in the file: it may be missing.
      const vehicle = await training?.load(lap.session).then((t) => t.runs.filter((r) => r.first_lap <= lap.lap).pop()?.vehicle).catch(() => undefined)
      setSaid(await saveFile(keepFile, name, new Blob([lapMotec(read, { track, vehicle: vehicle ?? '', at_ms })])))
    } catch (e) {
      setSaid(`Pas enregistré : ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {said && <p role="status" className="text-fg-2">{said}</p>}
      <Button variant="ghost" className="px-3" title="Un tableau, pour Excel" onClick={() => void save('csv')}>Exporter en CSV</Button>
      <Button variant="ghost" className="px-3" title="Un fichier .ld, pour MoTeC i2" onClick={() => void save('ld')}>Exporter pour MoTeC</Button>
    </div>
  )
}
