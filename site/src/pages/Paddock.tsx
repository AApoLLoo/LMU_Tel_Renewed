// The Paddock: teams that know each other see where each one's race is, and visit each other.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { SERVER_URL, type Lineup } from '../api/client'
import { useAuth } from '../api/useAuth'
import type { WebSocketLike } from '../live/connection'
import { useLive } from '../live/useLive'
import { useLiveStore } from '../live/useLiveStore'
import { rivalOf } from '../paddock/duel'
import { EngineerBanner } from '../paddock/Engineer'
import { GarageCard } from '../paddock/GarageCard'
import { MyGarage } from '../paddock/MyGarage'
import { usePaddock } from '../paddock/usePaddock'
import type { GarageLevel, GaragePc, MyGarage as Mine, PaddockInfo, PaddockState } from '../protocol'
import { isSolo } from '../solo'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextField } from '../ui/Field'
import { Loading } from '../ui/Loading'
import { Modal } from '../ui/Modal'
import { useNow } from '../useNow'

const go = 'flex min-h-10 items-center rounded-[9px] bg-ink-raised px-4 text-sm font-medium text-fg-1 hover:bg-ink-hover'

type Run = (action: () => Promise<PaddockState>) => Promise<boolean>
type Settle = (action: () => Promise<unknown>, done: (mine: Mine | null) => boolean) => Promise<boolean>

/** Before being in a Paddock. */
function Entrance({ me, run }: { me: string; run: Run }) {
  const { client } = useAuth()
  const [mine, setMine] = useState(me)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<'create' | 'join' | null>(null)
  const enter = (which: 'create' | 'join', action: () => Promise<PaddockState>) => async (e: FormEvent) => {
    e.preventDefault()
    setBusy(which)
    await run(action)
    setBusy(null)
  }
  const nameless = !mine.trim()
  return (
    <>
      <Card>
        <p className="max-w-2xl text-fg-1">Retrouve les équipes que tu connais : vous voyez où en est la course de chacun, et vous pouvez visiter leur tableau de bord sans rien y changer.</p>
        <p className="mt-2 max-w-2xl text-sm text-fg-2">Vos PC se relient directement, sans serveur : chacun peut connaître l'adresse Internet des autres, et voir quand ton appli est ouverte, même garage fermé.</p>
        <div className="mt-4 max-w-sm"><TextField label="Ton nom" maxLength={32} value={mine} onChange={(e) => setMine(e.target.value)} required /></div>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Avec un code">
          <form className="flex flex-col gap-3" onSubmit={enter('join', () => client.joinPaddock(mine, code.trim()))}>
            <TextField label="Code reçu" placeholder="PADDOCK-…" autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} required />
            <Button variant="primary" type="submit" disabled={busy !== null || nameless}>{busy === 'join' ? 'Liaison en cours…' : 'Rejoindre'}</Button>
          </form>
        </Card>
        <Card title="Le premier à venir">
          <form className="flex flex-col gap-3" onSubmit={enter('create', () => client.createPaddock(mine, name))}>
            <TextField label="Nom du Paddock" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} required />
            <Button variant="primary" type="submit" disabled={busy !== null || nameless}>Créer un Paddock</Button>
          </form>
        </Card>
      </div>
    </>
  )
}

function Invite({ code, onClose }: { code: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <Modal title="Inviter une équipe" onClose={onClose}>
      {code ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-2">Envoie ce code à ceux que tu veux voir ici. Il reste le même, et quiconque l'a peut entrer. Ton appli doit être ouverte quand ils le collent.</p>
          <TextField label="Code du Paddock" readOnly value={code} onFocus={(e) => e.target.select()} />
          <Button variant="primary" onClick={() => navigator.clipboard.writeText(code).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Code copié' : 'Copier le code'}</Button>
        </div>
      ) : <p className="text-sm text-fg-2">Le code arrive : ton PC cherche encore Internet.</p>}
    </Modal>
  )
}

function Leave({ run, onClose }: { run: Run; onClose: () => void }) {
  const { client } = useAuth()
  const [busy, setBusy] = useState(false)
  return (
    <Modal title="Quitter ce Paddock ?" onClose={onClose}>
      <p className="text-sm text-fg-2">Ton garage disparaît chez les autres, et les défis disparaissent d'ici. Il te faudra un code pour revenir.</p>
      <div className="mt-4 flex justify-end gap-3">
        <Button onClick={onClose}>Rester</Button>
        <Button variant="danger" disabled={busy} onClick={async () => {
          setBusy(true)
          await run(client.leavePaddock)
          onClose()
        }}>Quitter le Paddock</Button>
      </div>
    </Modal>
  )
}

function Garages({ info, team, run, settle, makeSocket }: { info: PaddockInfo; team: Lineup | null; run: Run; settle: Settle; makeSocket?: (url: string) => WebSocketLike }) {
  const { client, token } = useAuth()
  // My own race, to say who is in it.
  const { store } = useLiveStore({ url: `${SERVER_URL.replace(/^http/, 'ws')}/ws/site`, token: info.mine && token, teamId: info.mine?.team_id ?? '', light: true, makeSocket })
  const field = useLive(store, (s) => s.field)
  const now = useNow(60_000)
  const { mine } = info
  const leads = team?.myRole === 'leader'
  const change = (g: { name?: string; level?: GarageLevel }) => settle(() => client.setGarage(mine!.team_id, g), (m) => !g.level || m?.level === g.level)
  const wall = mine && leads
    ? { engineer: mine.engineer, invite: (pc: GaragePc) => settle(() => client.inviteEngineer(mine.team_id, pc), (m) => m?.engineer?.id === pc.id) }
    : undefined
  return (
    <>
      {mine?.engineer && <EngineerBanner engineer={mine.engineer} stop={leads ? () => settle(() => client.thankEngineer(mine.team_id), (m) => !m?.engineer) : undefined} />}
      {mine
        ? <MyGarage mine={mine} seenBy={info.seen_by} canChange={leads} change={change} offer={(show, offered) => run(() => client.offerSetups(show, offered))} />
        : <Card title="Mon garage">Fermé tant que tu relis une ancienne course.</Card>}
      {info.garages.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {info.garages.map((g) => <GarageCard key={g.id} garage={g} now={now} rival={rivalOf(g.live, field)} wall={wall} />)}
        </div>
      ) : <Card>Aucune autre équipe pour l'instant : envoie-leur le code avec « Inviter ».</Card>}
    </>
  )
}

export function Paddock({ makeSocket }: { makeSocket?: (url: string) => WebSocketLike }) {
  const { client } = useAuth()
  const { state, error, run, settle } = usePaddock()
  const said = (useLocation().state as { message?: string } | null)?.message
  // The only team this PC's own server knows at the moment.
  const [team, setTeam] = useState<Lineup | null>(null)
  const [asking, setAsking] = useState<'invite' | 'leave' | null>(null)
  const close = useCallback(() => setAsking(null), [])
  useEffect(() => {
    client.myLineups().then((all) => setTeam(all[0] ?? null)).catch(() => {})
  }, [client])
  if (!isSolo()) return <Navigate to="/" replace />
  const info = state?.paddock
  return (
    <div className="enter mx-auto flex min-h-screen max-w-6xl flex-col gap-4 p-4 lg:px-6">
      <header className="flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2">
        <Link to={team ? `/equipe/${encodeURIComponent(team.id)}` : '/'} aria-label="Mon tableau de bord" className="rounded-lg py-2 text-sm font-bold text-fg-2 hover:text-fg-1">‹ Mon tableau de bord</Link>
        <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold italic">{info?.name || 'Paddock'}</h1>
        {info && (
          <div className="flex flex-wrap gap-2">
            {info.garages.length > 0 && <Link to="/paddock/mur" className={go}>Mur d'écrans</Link>}
            <Link to="/paddock/plans" className={go}>Plans</Link>
            <Link to="/paddock/defis" className={go}>Défis</Link>
            <Button variant="primary" onClick={() => setAsking('invite')}>Inviter</Button>
            <Button variant="ghost" onClick={() => setAsking('leave')}>Quitter</Button>
          </div>
        )}
      </header>
      {said && <Card variant="alert">{said}</Card>}
      {error && <Card variant="alert"><span role="alert">{error}</span></Card>}
      {info ? <Garages info={info} team={team} run={run} settle={settle} makeSocket={makeSocket} /> : state ? <Entrance me={state.me} run={run} /> : !error && <Loading />}
      {asking === 'invite' && info && <Invite code={info.code} onClose={close} />}
      {asking === 'leave' && info && <Leave run={run} onClose={close} />}
    </div>
  )
}
