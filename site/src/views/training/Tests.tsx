// What the driver sets out to try: the test chosen goes to the next run out of the pits.
import { useState } from 'react'
import { useDashboard } from '../../dashboard/context'
import type { PracticeTest, TestGoal } from '../../protocol'
import { Button } from '../../ui/Button'
import { SelectField, TextField } from '../../ui/Field'
import type { Row } from './RunList'

const GOALS: Record<TestGoal, { label: string; laps: number }> = {
  pace: { label: 'Rythme', laps: 5 },
  long_run: { label: 'Relais long', laps: 15 },
  saving: { label: 'Économie', laps: 8 },
  setup: { label: 'Setup', laps: 6 },
}

export function Tests({ tests, rows, onChange }: { tests: PracticeTest[]; rows: Row[]; onChange: (tests: PracticeTest[]) => void }) {
  const training = useDashboard().training!
  const [goal, setGoal] = useState<TestGoal>('pace')
  const [laps, setLaps] = useState(String(GOALS.pace.laps))
  const [name, setName] = useState('')
  const [failed, setFailed] = useState<string | null>(null)

  const change = async (answer: Promise<PracticeTest[]>) => {
    try {
      onChange(await answer)
      setFailed(null)
      return true
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'Erreur inconnue')
      return false
    }
  }
  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    if (await change(training.addTest({ goal, name: name.trim() || GOALS[goal].label, laps: Number(laps) }))) setName('')
  }
  const state = (t: PracticeTest) => {
    if (t.state === 'active') return 'pour la prochaine sortie'
    const run = rows.find((r) => r.run?.test_id === t.id)
    if (t.state === 'done' && run) return `${run.done} / ${t.laps} tours`
    return `${t.laps} tour${t.laps > 1 ? 's' : ''}${t.state === 'done' ? ', fait' : ''}`
  }

  return (
    <section className="nmfs-panel grid gap-x-8 gap-y-4 p-5 md:grid-cols-2 xl:grid-cols-1">
      <h2 className="flex min-h-10 items-center font-medium md:col-span-2 xl:col-span-1">Essais</h2>
      {tests.length === 0 ? (
        <p className="text-sm text-fg-2">Prépare ce que tu veux essayer, puis choisis un essai avant de sortir des stands : il se rattache à la série qui commence.</p>
      ) : (
        <ul className="-ml-3 -mr-1 flex flex-col gap-1">
          {tests.map((t) => {
            const active = t.state === 'active'
            return (
              <li key={t.id} aria-label={`Essai ${t.name}`} className={`flex items-center gap-2 rounded-[9px] py-2 pl-3 pr-1 ${active ? 'bg-ink-raised' : ''}`}>
                <div className="min-w-0 flex-1">
                  <p className={`break-words font-medium ${t.state === 'done' ? 'text-fg-2' : ''}`}>{t.name}</p>
                  <p className={`text-sm ${active ? 'text-us' : 'text-fg-3'}`}>
                    {t.name !== GOALS[t.goal].label && `${GOALS[t.goal].label} · `}{state(t)}
                  </p>
                </div>
                <Button variant="ghost" className="px-3" aria-label={`${active ? 'Ne plus choisir' : 'Choisir'} l'essai ${t.name}`} onClick={() => change(training.setTest(t.id, active ? 'todo' : 'active'))}>
                  {active ? 'Annuler' : t.state === 'done' ? 'Refaire' : 'Choisir'}
                </Button>
                <Button variant="ghost" className="w-10 px-0 text-fg-3" aria-label={`Supprimer l'essai ${t.name}`} onClick={() => change(training.removeTest(t.id))}>✕</Button>
              </li>
            )
          })}
        </ul>
      )}
      <form onSubmit={add} className="grid content-start grid-cols-[minmax(0,1fr)_5.5rem] items-end gap-3">
        <SelectField label="But" value={goal} onChange={(e) => {
          const next = e.target.value as TestGoal
          setGoal(next)
          setLaps(String(GOALS[next].laps))
        }}>
          {Object.entries(GOALS).map(([id, g]) => <option key={id} value={id}>{g.label}</option>)}
        </SelectField>
        <TextField label="Tours" type="number" min={1} max={200} required value={laps} onChange={(e) => setLaps(e.target.value)} />
        <div className="col-span-2"><TextField label="Nom" placeholder={GOALS[goal].label} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <Button type="submit" className="col-span-2">Ajouter l'essai</Button>
      </form>
      {failed && <p role="alert" className="text-sm text-neg md:col-span-2 xl:col-span-1">Pas enregistré : {failed}</p>}
    </section>
  )
}
