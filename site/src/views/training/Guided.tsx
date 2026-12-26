// A test led step by step: laps for reference, one setting changed, the same laps, then which was faster.
import { useState } from 'react'
import { useDashboard } from '../../dashboard/context'
import { guide, type Change, type Guide, type Step } from '../../engine/guided'
import { MIN_CLEAN } from '../../engine/runs'
import { seconds } from '../../format'
import { useSampled } from '../../live/useLive'
import { Button } from '../../ui/Button'
import type { Row } from './RunList'

const KEY = 'nmfs.guided'
const STEPS: Record<Step['at'], number> = { reference: 1, blind: 1, change: 2, try: 3, verdict: 4 }
const NAMES = ['Référence', 'Un réglage', 'Essai', 'Verdict']

function load(session: string): Guide | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Guide & { session: string }) | null
    return kept?.session === session ? kept : null
  } catch {
    return null
  }
}

const was = (c: Change) => `${c.label} : ${c.a} → ${c.b}`
const laps = (n: number) => `${n} tour${n > 1 ? 's' : ''} propre${n > 1 ? 's' : ''} sur ${MIN_CLEAN}`

export function Guided({ session, rows }: { session: string; rows: Row[] }) {
  const { env } = useSampled(useDashboard().store)
  const [g, setG] = useState(() => load(session))
  const go = (next: Guide | null) => {
    if (next) localStorage.setItem(KEY, JSON.stringify({ session, ...next }))
    else localStorage.removeItem(KEY)
    setG(next)
  }

  if (!g) {
    // The run in progress, or the last one, already gives the reference when it is long enough.
    const from = rows[rows.length - 1]?.firstLap ?? 0
    return (
      <section className="nmfs-panel flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0 flex-1 basis-80">
          <h2 className="font-medium">Essai guidé</h2>
          <p className="mt-1 max-w-prose text-sm text-fg-2">{MIN_CLEAN} tours, un seul réglage changé, {MIN_CLEAN} tours, puis on compare. L'appli vérifie que rien d'autre n'a bougé.</p>
        </div>
        <Button onClick={() => go({ from, after: from })}>Commencer</Button>
      </section>
    )
  }

  const step = guide(rows, g, env?.setup ?? [])
  const name = (firstLap: number) => rows.find((r) => r.firstLap === firstLap)!.name
  return (
    <section aria-label="Essai guidé" className="nmfs-panel flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">Essai guidé</h2>
        <Button variant="ghost" onClick={() => go(null)}>Arrêter</Button>
      </div>
      <ol className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {NAMES.map((n, i) => <li key={n} aria-current={STEPS[step.at] === i + 1 ? 'step' : undefined} className={STEPS[step.at] === i + 1 ? 'font-medium text-us' : 'text-fg-3'}>{i + 1}. {n}</li>)}
      </ol>
      <div role="status" className="max-w-prose">
        {step.at === 'reference' && <p>Roule {MIN_CLEAN} tours propres d'affilée avec ton setup de départ, sans repasser au garage : {laps(step.laps)}.</p>}
        {step.at === 'blind' && <p>Les réglages n'ont pas été lus pour cette série. Entre au garage dans le jeu, ressors, et refais {MIN_CLEAN} tours propres.</p>}
        {step.at === 'change' && (step.changes.length === 0 ? <p>Référence prise : « {name(step.reference.firstLap)} ». Rentre au garage et change un seul réglage. Remets la même essence qu'à la référence.</p>
          : step.changes.length === 1 ? <p><b className="font-medium">{was(step.changes[0]!)}</b>. C'est bon : sors des stands et refais {MIN_CLEAN} tours propres.</p>
          : (
            <>
              <p>{step.changes.length} réglages ont changé : on ne saurait pas lequel joue. Garde-en un, et remets les autres comme avant :</p>
              <ul className="mt-2 list-disc pl-5 text-sm text-fg-2">{step.changes.map((c) => <li key={c.label}>{c.label} : remets {c.a} (là : {c.b})</li>)}</ul>
            </>
          ))}
        {step.at === 'try' && <p><b className="font-medium">{was(step.change)}</b>. Continue sans repasser au garage : {laps(step.laps)}.</p>}
        {step.at === 'verdict' && (
          <>
            <p className="font-semibold">
              {step.result.verdict === 'b' ? `${step.change.label} : ${seconds(Math.abs(step.result.deltaS!), 2)} de mieux au tour.`
                : step.result.verdict === 'a' ? `${step.change.label} : ${seconds(Math.abs(step.result.deltaS!), 2)} de perdu au tour.`
                : `${step.change.label} : pas de différence nette${step.result.deltaS === null ? '' : ` (${seconds(Math.abs(step.result.deltaS), 2)} au tour, moins que ce qui change d'un tour à l'autre)`}.`}
            </p>
            <p className="mt-1 text-sm text-fg-2">{was(step.change)}</p>
            {step.result.warnings.includes('fuel') && <p className="mt-1 text-sm text-flag">L'essence au départ n'était pas la même : le rythme en dépend.</p>}
            {step.result.warnings.includes('wet') && <p className="mt-1 text-sm text-flag">La piste était plus mouillée dans une des deux séries.</p>}
            <div className="mt-3 flex flex-wrap gap-3">
              <Button variant={step.result.verdict === 'b' ? 'primary' : 'secondary'} onClick={() => go({ from: step.tried.firstLap, after: step.tried.firstLap })}>Garder ce réglage</Button>
              <Button variant={step.result.verdict === 'a' ? 'primary' : 'secondary'} onClick={() => go({ from: step.reference.firstLap, after: step.tried.firstLap })}>Revenir en arrière</Button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
