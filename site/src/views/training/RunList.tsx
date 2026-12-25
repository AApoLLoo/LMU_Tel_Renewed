// One line per run out of the pits: what it measured, its name and its note.
import { useState } from 'react'
import type { RunStats } from '../../engine/runs'
import { lapTime, liters, percent, seconds, WAITING } from '../../format'

export interface Row extends RunStats {
  /** From 1. */
  n: number
  /** Its test's name or its number, until the driver names it. */
  byDefault: string
  name: string
}

type Say = (firstLap: number, said: { name?: string; note?: string }) => Promise<unknown>

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`

/** A text kept as soon as it is left. Not saved, it stays there with the reason. */
function Said({ label, value, placeholder, max, long, className, onSave }: {
  label: string; value: string; placeholder: string; max: number; long?: boolean; className: string; onSave: (text: string) => Promise<unknown>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const leave = async () => {
    if (draft === null) return
    if (draft.trim() !== value) {
      try {
        await onSave(draft.trim())
      } catch (e) {
        return setFailed(e instanceof Error ? e.message : 'Erreur inconnue')
      }
    }
    setFailed(null)
    // Unless it was taken up again meanwhile.
    setDraft((d) => (d === draft ? null : d))
  }
  const Tag = long ? 'textarea' : 'input'
  return (
    <>
      <Tag
        aria-label={label} value={draft ?? value} placeholder={placeholder} maxLength={max} rows={long ? 1 : undefined}
        className={`-mx-2 block w-full rounded-md border border-transparent bg-transparent px-2 py-1 placeholder:text-fg-3 hover:border-line focus:border-us ${className}`}
        onFocus={() => setDraft((d) => d ?? value)} onChange={(e) => setDraft(e.target.value)} onBlur={leave}
      />
      {failed && <p role="alert" className="text-sm text-neg">Pas enregistré : {failed}</p>}
    </>
  )
}

const conditions = (r: Row, cars: boolean) => [
  cars && r.run?.vehicle,
  r.run?.compound,
  r.run?.fuel_l != null && liters(r.run.fuel_l, 0),
  r.run?.wetness != null && (r.run.wetness > 0.05 ? `piste mouillée à ${percent(r.run.wetness * 100)}` : 'piste sèche'),
].filter(Boolean).join(' · ')

export function RunList({ rows, pair, onPick, onSay }: { rows: Row[]; pair: number[]; onPick: (firstLap: number) => void; onSay: Say | null }) {
  const cars = new Set(rows.flatMap((r) => r.run?.vehicle || [])).size > 1
  const energy = rows.some((r) => r.vePerLap !== null)
  const th = 'pb-2 pl-4 text-right align-bottom text-xs font-normal text-fg-3'
  const td = 'whitespace-nowrap py-3 pl-4 text-right font-mono'
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className={th}><span className="sr-only">Comparer</span></th>
            <th className="pb-2 pl-3 text-left align-bottom text-xs font-normal text-fg-3">Série</th>
            <th className={th}>Tours</th>
            <th className={th} title="Le tour du milieu parmi les tours propres, et de combien les autres s'en écartent">Rythme</th>
            <th className={th}>Meilleur</th>
            <th className={th}>Carburant par tour</th>
            {energy && <th className={th}>Énergie par tour</th>}
            <th className={th} title="Du pneu qui s'use le plus">Usure par tour</th>
            <th className={th} title="Ce que le rythme perd à chaque tour, l'essence qui s'allège comprise">Perte par tour</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.session}-${r.firstLap}`} aria-label={`Série ${r.n}`} className="border-t border-line align-top">
              <td className="w-10 py-1">
                <label className="flex size-10 items-center justify-center">
                  <input type="checkbox" className="size-4" aria-label={`Comparer la série ${r.n}`} checked={pair.includes(r.firstLap)} onChange={() => onPick(r.firstLap)} />
                </label>
              </td>
              <td className="min-w-48 py-2 pl-3 pr-2">
                {onSay
                  ? <Said label={`Nom de la série ${r.n}`} value={r.run?.name ?? ''} placeholder={r.byDefault} max={80} className="font-medium" onSave={(name) => onSay(r.firstLap, { name })} />
                  : <p className="py-1 font-medium">{r.name}</p>}
                <p className="text-fg-2">{conditions(r, cars)}</p>
                {onSay
                  ? <Said long label={`Note de la série ${r.n}`} value={r.run?.note ?? ''} placeholder="Ajouter une note" max={2000} className="resize-none text-fg-2 [field-sizing:content]" onSave={(note) => onSay(r.firstLap, { note })} />
                  : r.run?.note && <p className="whitespace-pre-line py-1 text-fg-2">{r.run.note}</p>}
              </td>
              <td className={td}>
                {plural(r.done, 'tour')}
                {r.clean !== r.done && <div className="text-fg-3">{plural(r.clean, 'propre')}</div>}
              </td>
              <td className={`${td} text-fg-1`}>
                {lapTime(r.medianS).replace(/\d\d$/, '')}
                {r.spreadS !== null && <div className="text-fg-3">± {r.spreadS.toFixed(1)}</div>}
              </td>
              <td className={td}>{lapTime(r.bestS)}</td>
              <td className={td}>{liters(r.fuelPerLap)}</td>
              {energy && <td className={td}>{percent(r.vePerLap, 1)}</td>}
              <td className={td}>{percent(r.wearPctPerLap, 1)}</td>
              <td className={td}>{r.degS === null ? WAITING : seconds(r.degS, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
