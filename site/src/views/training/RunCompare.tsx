// Two runs side by side, and whether one is really faster.
import { useState } from 'react'
import { useDashboard } from '../../dashboard/context'
import { compareRuns, MIN_CLEAN, type RunComparison, type RunWarning } from '../../engine/runs'
import { setupDiff } from '../../engine/setup'
import { lapTime, liters, percent, seconds, WAITING } from '../../format'
import { Button } from '../../ui/Button'
import type { Row } from './RunList'

const WARNINGS: Record<RunWarning, string> = {
  few_laps: `Il faut au moins ${MIN_CLEAN} tours propres dans chaque série.`,
  car: 'Les deux séries ne sont pas sur la même voiture.',
  fuel: "L'essence au départ n'est pas la même : le rythme en dépend.",
  wet: 'Conditions différentes : la piste était plus mouillée dans une des deux séries.',
}

function verdict(c: RunComparison, a: Row, b: Row): string {
  if (c.verdict !== 'inconclusive') return `« ${c.verdict === 'a' ? a.name : b.name} » est plus rapide de ${seconds(Math.abs(c.deltaS!))} au tour.`
  if (c.warnings.includes('few_laps') || c.warnings.includes('car')) return 'Pas concluant.'
  return `Pas concluant : l'écart (${seconds(Math.abs(c.deltaS!), 2)} au tour) est plus petit que ce qui change d'un tour à l'autre.`
}

const FIGURES: { label: string; of: (r: Row) => number | null; text: (v: number | null) => string; digits: number }[] = [
  { label: 'Rythme', of: (r) => r.medianS, text: lapTime, digits: 3 },
  { label: 'Meilleur tour', of: (r) => r.bestS, text: lapTime, digits: 3 },
  { label: 'Écart entre les tours', of: (r) => r.spreadS, text: (v) => seconds(v, 2), digits: 2 },
  { label: 'Carburant par tour', of: (r) => r.fuelPerLap, text: (v) => liters(v, 2), digits: 2 },
  { label: 'Énergie par tour', of: (r) => r.vePerLap, text: (v) => percent(v, 2), digits: 2 },
  { label: 'Usure par tour', of: (r) => r.wearPctPerLap, text: (v) => percent(v, 2), digits: 2 },
  { label: 'Perte par tour', of: (r) => r.degS, text: (v) => seconds(v, 2), digits: 2 },
]

const signed = (v: number, digits: number) => {
  // The sign of the rounded value.
  const r = Number(v.toFixed(digits))
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(digits)}`
}

/** What was changed in the garage between the two. */
function SetupChanges({ a, b }: { a: Row; b: Row }) {
  const [before, after] = [a.run?.setup ?? [], b.run?.setup ?? []]
  if (!before.length && !after.length) return null
  if (!before.length || !after.length) return <p className="text-sm text-fg-2">Le setup d'une des deux séries n'a pas été relevé.</p>
  const changes = setupDiff(before, after)
  if (!changes.length) return <p className="text-sm text-fg-2">Même setup dans les deux séries.</p>
  return (
    <div className="overflow-x-auto">
      <table aria-label="Réglages changés" className="w-full max-w-3xl text-sm">
        <thead>
          <tr className="text-right text-fg-2">
            <th className="pb-2 text-left font-semibold text-fg-1">Réglages changés</th>
            <th className="max-w-40 truncate pb-2 pl-4 font-medium">{a.name}</th>
            <th className="max-w-40 truncate pb-2 pl-4 font-medium">{b.name}</th>
          </tr>
        </thead>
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
  )
}

export function RunCompare({ a, b }: { a: Row; b: Row }) {
  const { traces, openLaps } = useDashboard()
  const [missing, setMissing] = useState<string | null>(null)
  const c = compareRuns(a, b)
  // The faster one is looked at against the other.
  const [shown, reference] = c.verdict === 'a' ? [a, b] : [b, a]

  const open = async () => {
    if (!traces || !openLaps || shown.bestLap === null || reference.bestLap === null) return
    const wanted = [shown.bestLap, reference.bestLap]
    try {
      const kept = new Set((await traces.laps(shown.session)).filter((l) => l.has_samples).map((l) => l.lap))
      const without = wanted.filter((lap) => !kept.has(lap))
      if (without.length) return setMissing(`Pas de trace pour ${without.map((n) => `le tour ${n}`).join(' ni ')}. Elles se gardent quand « Enregistrer les tours » est activé dans les réglages de l'appli.`)
    } catch {
      return setMissing("Le serveur n'a pas envoyé les tours.")
    }
    openLaps({ lap: { session: shown.session, lap: wanted[0]! }, reference: { session: reference.session, lap: wanted[1]! } })
  }

  return (
    <section className="fbt-panel flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p data-testid="verdict" className="max-w-prose">
          <span className={`text-lg font-semibold ${c.verdict === 'inconclusive' ? 'text-fg-1' : 'text-pos'}`}>{verdict(c, a, b)}</span>
          {c.warnings.map((w) => <span key={w} className="mt-1 block text-sm text-flag">{WARNINGS[w]}</span>)}
        </p>
        {traces && openLaps && a.bestLap !== null && b.bestLap !== null && <Button onClick={open}>Voir les meilleurs tours</Button>}
      </div>
      {missing && <p role="alert" className="max-w-prose text-sm text-flag">{missing}</p>}
      <div className="overflow-x-auto">
        <table className="w-full max-w-3xl text-sm">
          <thead>
            <tr className="text-right text-fg-2">
              <td />
              <th className="max-w-40 truncate pb-2 pl-4 font-medium">{a.name}</th>
              <th className="max-w-40 truncate pb-2 pl-4 font-medium">{b.name}</th>
              <th className="pb-2 pl-4 font-normal text-fg-3">Différence</th>
            </tr>
          </thead>
          <tbody>
            {FIGURES.filter((f) => f.of(a) !== null || f.of(b) !== null).map((f) => {
              const [x, y] = [f.of(a), f.of(b)]
              return (
                <tr key={f.label} className="border-t border-line text-right">
                  <th className="py-2 text-left font-normal text-fg-2">{f.label}</th>
                  <td className="py-2 pl-4 font-mono">{f.text(x)}</td>
                  <td className="py-2 pl-4 font-mono">{f.text(y)}</td>
                  <td className="py-2 pl-4 font-mono text-fg-2">{x === null || y === null ? WAITING : signed(y - x, f.digits)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {!c.warnings.includes('car') && <SetupChanges a={a} b={b} />}
    </section>
  )
}
