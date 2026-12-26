// The races that those of the Paddock plan to run together.
import { useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../api/useAuth'
import { dayText, duration } from '../format'
import { raceState } from '../paddock/agenda'
import { useList } from '../paddock/useList'
import { usePaddock } from '../paddock/usePaddock'
import type { Agenda, Meeting } from '../protocol'
import { isSolo } from '../solo'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { SelectField, TextField } from '../ui/Field'
import { Loading } from '../ui/Loading'
import { Modal } from '../ui/Modal'
import { useNow } from '../useNow'

const TEXT_MAX = 100
/** Minutes. */
const LASTS = [20, 40, 60, 90, 120, 180, 240, 360, 480, 600, 720, 1440]

type Run = (action: () => Promise<Agenda>) => Promise<boolean>

function Propose({ run, onClose }: { run: Run; onClose: () => void }) {
  const { client } = useAuth()
  const [track, setTrack] = useState('')
  const [start, setStart] = useState('')
  const [lasts, setLasts] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const propose = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    // The field gives the time of this PC.
    await run(() => client.proposeRace({ track, start_ms: new Date(start).getTime(), hours: lasts ? Number(lasts) / 60 : null, note }))
    onClose()
  }
  return (
    <Modal title="Proposer une course" onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={propose}>
        <TextField label="Circuit" maxLength={TEXT_MAX} value={track} onChange={(e) => setTrack(e.target.value)} required />
        <TextField label="Départ, à ton heure" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
        <SelectField label="Durée" value={lasts} onChange={(e) => setLasts(e.target.value)}>
          <option value="">Pas encore choisie</option>
          {LASTS.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : duration(m * 60)}</option>)}
        </SelectField>
        <TextField label="Note (facultative)" placeholder="Serveur, voitures, qui roule avec qui…" maxLength={TEXT_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="mt-1 flex justify-end gap-3">
          <Button onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" disabled={busy}>Proposer</Button>
        </div>
      </form>
    </Modal>
  )
}

function Race({ race, me, now, run }: { race: Meeting; me: string; now: number; run: Run }) {
  const { client } = useAuth()
  const [busy, setBusy] = useState(false)
  const act = (action: () => Promise<Agenda>) => async () => {
    setBusy(true)
    await run(action)
    setBusy(false)
  }
  const mine = race.coming.find((c) => c.pc === me)?.coming
  const said = (coming: boolean) => race.coming.filter((c) => c.coming === coming).map((c) => (c.pc === me ? 'toi' : c.name)).join(', ')
  const [yes, no] = [said(true), said(false)]
  return (
    <article className="nmfs-panel flex flex-col gap-3 p-4 text-sm text-fg-2">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-semibold italic text-fg-1">{race.track}</h2>
        <b className="font-semibold text-fg-1">{raceState(race, now)}</b>
        <p className="w-full"><span className="first-letter:uppercase inline-block">{dayText(race.start_ms)}</span>{race.hours !== null && `, ${duration(race.hours * 3600)} de course`}</p>
      </header>
      {race.note && <p className="break-words text-fg-1">{race.note}</p>}
      <div>
        <p>Proposée par {race.pc === me ? 'toi' : race.name}</p>
        {yes && <p>Présents : <span className="text-fg-1">{yes}</span></p>}
        {no && <p>Absents : {no}</p>}
      </div>
      <div className="mt-auto flex flex-wrap gap-2">
        <Button variant={mine === true ? 'primary' : 'secondary'} aria-pressed={mine === true} disabled={busy} onClick={act(() => client.answerRace(race.id, true))}>Je viens</Button>
        <Button variant={mine === false ? 'primary' : 'secondary'} aria-pressed={mine === false} disabled={busy} onClick={act(() => client.answerRace(race.id, false))}>Je ne peux pas</Button>
        {race.pc === me && <Button variant="ghost" className="ml-auto" disabled={busy} onClick={act(() => client.callOffRace(race.id))}>Retirer la course</Button>}
      </div>
    </article>
  )
}

export function Calendar() {
  const { client } = useAuth()
  const { state, error: lost } = usePaddock()
  const { list, error, run } = useList(client.agenda)
  const [proposing, setProposing] = useState(false)
  const now = useNow(30_000)
  if (!isSolo() || (state && !state.paddock)) return <Navigate to="/paddock" replace />
  const wrong = error ?? lost
  return (
    <div className="enter mx-auto flex min-h-screen max-w-6xl flex-col gap-4 p-4 lg:px-6">
      <header className="flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2">
        <Link to="/paddock" aria-label="Le Paddock" className="rounded-lg py-2 text-sm font-bold text-fg-2 hover:text-fg-1">‹ Le Paddock</Link>
        <h1 className="min-w-0 flex-1 text-2xl font-semibold italic">Le calendrier</h1>
        <Button variant="primary" onClick={() => setProposing(true)}>Proposer une course</Button>
      </header>
      {wrong && <Card variant="alert"><span role="alert">{wrong}</span></Card>}
      {list ? (list.meetings.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {list.meetings.map((m) => <Race key={m.id} race={m} me={list.me} now={now} run={run} />)}
        </div>
      ) : <Card>Aucune course prévue. Propose un circuit et une date : chacun dit s'il vient, et voit l'heure de chez lui.</Card>) : !wrong && <Loading />}
      {proposing && <Propose run={run} onClose={() => setProposing(false)} />}
    </div>
  )
}
