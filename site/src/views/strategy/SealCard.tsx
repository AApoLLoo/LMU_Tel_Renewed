import { useState } from 'react'
import type { SealSource } from '../../dashboard/context'
import { planOf } from '../../engine/sealed'
import type { StrategyInput } from '../../engine/strategyEngine'
import { PlanLines } from '../../paddock/PlanLines'
import { useSeal } from '../../paddock/useSeal'
import type { SealedPlan } from '../../protocol'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'

const inWords = ({ stops, laps }: SealedPlan) => `${stops.length || 'aucun'} arrêt${stops.length > 1 ? 's' : ''}, ${laps} tours`

/** The plan of the race under way, that nobody else reads and that I no longer change until the flag. */
export function SealCard({ source, session, input }: { source: SealSource; session: string; input: StrategyInput }) {
  const { seal, ask } = useSeal(source.load)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (seal === undefined) return null
  const mine = seal?.session_id === session ? seal : null
  const plan = mine ? mine.plan : planOf(input)

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await ask()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
    setAsking(false)
  }
  const twice = (first: string, sure: string, action: () => Promise<unknown>) => (
    <div className="mt-3 flex flex-wrap gap-2">
      {asking
        ? <><Button variant="primary" disabled={busy || !plan} onClick={() => act(action)}>{sure}</Button><Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>Non</Button></>
        : <Button disabled={!plan} onClick={() => setAsking(true)}>{first}</Button>}
    </div>
  )

  return (
    <Card title="Sous scellés">
      {!mine && <>
        <p className="text-sm text-fg-1">
          {plan
            ? <>Fige ton plan : {inWords(plan)} à ton rythme. Personne ne le verra avant l'arrivée, et tu ne pourras plus le changer.</>
            : 'Tu pourras figer ton plan après ton premier tour chronométré, tant que la course dure.'}
        </p>
        {twice('Mettre sous scellés', 'Oui, sceller ce plan', () => source.seal(session, input.currentLap, plan!))}
      </>}
      {mine && !mine.opened && <>
        <p className="text-sm text-fg-1">Sous scellés depuis le tour {mine.lap}{plan && <> : {inWords(plan)}</>}. Il s'ouvre à l'arrivée.</p>
        {twice('Ouvrir maintenant', 'Oui, montrer mon plan', () => source.open(session))}
      </>}
      {mine?.opened && plan && <PlanLines seal={mine} plan={plan} />}
      {error && <p role="alert" className="mt-2 text-sm text-neg">{error}</p>}
    </Card>
  )
}
