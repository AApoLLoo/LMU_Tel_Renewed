// When each driver cannot drive, written in the team's plan: the stints to come go to the others.
import { useState, type FormEvent } from 'react'
import { fromUtcMinute, toUtcMinute } from '../../engine/availability'
import type { Driver } from '../../engine/types'
import { setAway, type RacePlan } from '../../strategy/plan'
import { Button } from '../../ui/Button'
import { SelectField, TextField } from '../../ui/Field'
import { Modal } from '../../ui/Modal'

/** What a date field shows, on this clock. */
const localField = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

export function Availability({ plan, drivers, me, live, edit, onClose }: {
  plan: RacePlan
  drivers: Driver[]
  /** The account of this page. */
  me?: string
  live: boolean
  edit: (fn: (p: RacePlan) => RacePlan) => void
  onClose: () => void
}) {
  const [user, setUser] = useState(drivers.find((d) => d.user === me)?.user ?? drivers[0]?.user ?? '')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const start = toUtcMinute(from)
  const end = toUtcMinute(to)
  const add = (e: FormEvent) => {
    e.preventDefault()
    if (start === null || end === null) return
    edit((p) => setAway(p, user, [...(p.away[user] ?? []), [start, end]]))
    setFrom('')
    setTo('')
  }
  const absences = drivers.flatMap((d) => (plan.away[d.user] ?? []).map((range, k) => ({ d, range, k })))

  return (
    <Modal title="Disponibilités" onClose={onClose}>
      <form onSubmit={add} className="flex flex-col gap-3">
        <p className="text-sm text-fg-2">Quand un pilote ne peut pas rouler. Les relais proposés passent aux autres, et le plan prévient si tu le choisis quand même.</p>
        <SelectField label="Pilote" value={user} onChange={(e) => setUser(e.target.value)}>
          {drivers.map((d) => <option key={d.user} value={d.user}>{d.user}</option>)}
        </SelectField>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-3">
          <TextField label="Absent de" type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
          <TextField label="à" type="time" value={to} onChange={(e) => setTo(e.target.value)} />
          <Button type="submit" disabled={!user || start === null || end === null}>Ajouter</Button>
        </div>
      </form>
      {absences.length > 0 && (
        <ul className="mt-5 flex max-h-[35vh] flex-col gap-1 overflow-y-auto border-t border-line pt-3">
          {absences.map(({ d, range, k }) => {
            const text = `${fromUtcMinute(range[0])} à ${fromUtcMinute(range[1])}`
            return (
              <li key={`${d.user} ${k}`} className="flex items-center gap-2 text-sm">
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: d.color }} aria-hidden />
                <span className="min-w-0 truncate font-medium">{d.user}</span>
                <span className="ml-auto font-mono">{text}</span>
                <Button variant="ghost" className="w-10 px-0 text-fg-3" aria-label={`Retirer l’absence de ${d.user}, ${text}`}
                  onClick={() => edit((p) => setAway(p, d.user, (p.away[d.user] ?? []).filter((_, i) => i !== k)))}>✕</Button>
              </li>
            )
          })}
        </ul>
      )}
      {!live && (
        <div className="mt-5 border-t border-line pt-4">
          <TextField label="Départ de la course" type="datetime-local" value={plan.start_at_ms === null ? '' : localField(plan.start_at_ms)}
            onChange={(e) => { const at = new Date(e.target.value).getTime(); edit((p) => ({ ...p, start_at_ms: Number.isFinite(at) ? at : null })) }} />
          {plan.start_at_ms === null && absences.length > 0 && <p className="mt-2 text-sm text-flag">Sans l’heure du départ, les absences ne comptent pas encore.</p>}
        </div>
      )}
      <p className="mt-4 text-xs text-fg-3">À l’heure de ton PC, chaque jour. Les autres pilotes voient ces heures à la leur.</p>
    </Modal>
  )
}
