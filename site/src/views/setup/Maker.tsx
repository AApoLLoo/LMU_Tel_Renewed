// A new setup for the game: one of its files, with other notches. Nothing already there is touched.
import { useCallback, useMemo, useState } from 'react'
import type { GameSource } from '../../dashboard/context'
import { useAsk } from '../../dashboard/useAsk'
import { runLike, textsOf, type KnownSetup } from '../../engine/library'
import { byGroup, isSetup, label, plain, twin, WHEEL_NAMES, WHEELS, wheelRows } from '../../engine/setup'
import { dateText } from '../../format'
import type { DrivenRun, GameSetup, GameSetups } from '../../protocol'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Failed } from '../../ui/Failed'
import { SelectField, TextField } from '../../ui/Field'
import { Loading } from '../../ui/Loading'

interface Notch { key: string; value: number; was: number; min: number; max: number }

function Setting({ n, text, onChange }: { n: Notch; text: (key: string, value: number) => string; onChange: (value: number) => void }) {
  const name = label(n.key)
  const step = 'flex size-9 shrink-0 items-center justify-center rounded-md bg-ink-raised text-fg-1 hover:bg-ink-hover disabled:opacity-40'
  return (
    <div>
      <div className="flex items-center gap-2">
        <button type="button" className={step} aria-label={`Baisser ${name}`} disabled={n.value <= n.min} onClick={() => onChange(n.value - 1)}>−</button>
        <input type="range" className="min-w-16 flex-1 accent-us" aria-label={name} aria-valuetext={text(n.key, n.value)} min={n.min} max={n.max} value={n.value} onChange={(e) => onChange(Number(e.target.value))} />
        <button type="button" className={step} aria-label={`Monter ${name}`} disabled={n.value >= n.max} onClick={() => onChange(n.value + 1)}>+</button>
      </div>
      <p className={`mt-1 font-mono text-sm ${n.value === n.was ? 'text-fg-1' : 'text-us'}`}>
        {text(n.key, n.value)}{n.value !== n.was && <span className="text-fg-3"> (avant : {text(n.key, n.was)})</span>}
      </p>
    </div>
  )
}

function Editor({ all, runs, from, game, onMade }: { all: GameSetups; runs: DrivenRun[]; from: KnownSetup | null; game: GameSource; onMade: () => void }) {
  // Made from a run: a file of its car is needed to hold its settings.
  const fits = useMemo(() => (from ? all.files.find((f) => runLike(f, runs.filter((r) => r.setup.length && r.vehicle.startsWith(from.car)))) : all.files[0]), [all, runs, from])
  const [id, setId] = useState(fits?.id)
  const file = all.files.find((f) => f.id === id)
  const like = useMemo(() => file && runLike(file, runs), [file, runs])
  const texts = useMemo(() => (file ? textsOf(file, all.files, runs) : new Map<string, string>()), [file, all, runs])
  const taken = (f: GameSetup | undefined) => Object.fromEntries((from && f === fits ? from.setup : []).flatMap((s) => (f!.notches.some((n) => n.key === s.key && n.value !== s.value) ? [[s.key, s.value]] : [])))
  const [changed, setChanged] = useState<Record<string, number>>(() => taken(file))
  const [name, setName] = useState(from ? from.name ?? `Setup du ${dateText(from.at_ms).replaceAll('/', '-')}` : '')
  const [track, setTrack] = useState(() => all.tracks.find((t) => from?.track.toLowerCase().includes(t.toLowerCase())) ?? file?.track ?? all.tracks[0])
  const [together, setTogether] = useState(true)
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  if (from && !fits) return <Card title="Créer un setup"><p className="max-w-prose text-fg-2">Il faut un fichier de cette voiture pour y mettre ces réglages : au garage, enregistre une fois son setup dans le jeu, puis reviens ici.</p></Card>
  if (!file) return <Card title="Créer un setup"><p className="max-w-prose text-fg-2">Aucun setup enregistré dans le jeu. Au garage, enregistre celui de ta voiture : il servira de base.</p></Card>

  const range = new Map(like?.setup.map((s) => [s.key, s]))
  const notches: Notch[] = file.notches.filter(isSetup).flatMap(({ key, value }) => {
    const r = range.get(key)
    return r && r.max > r.min ? [{ key, value: changed[key] ?? value, was: value, min: r.min, max: r.max }] : []
  })
  const text = (key: string, value: number) => texts.get(`${key}=${value}`) ?? `cran ${value}`
  const set = (n: Notch, value: number) => {
    const other = together && notches.find((x) => x.key === twin(n.key))
    setSaid(null)
    setChanged((c) => {
      const next = { ...c }
      for (const x of other ? [n, other] : [n]) {
        const to = Math.min(x.max, Math.max(x.min, value))
        if (to === x.was) delete next[x.key]
        else next[x.key] = to
      }
      return next
    })
  }
  const count = Object.keys(changed).length
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const made = await game.make({ base: file.id, track: track!, name: name.trim(), notches: changed })
      setSaid({ ok: true, text: `« ${made.name} » est dans le jeu, au circuit ${track}. Au garage, charge-le comme un autre setup. La première fois, vérifie qu'un réglage changé ici y est bien.` })
      onMade()
    } catch (err) {
      setSaid({ ok: false, text: `Pas enregistré : ${err instanceof Error ? err.message : String(err)}` })
    }
    setBusy(false)
  }

  return (
    <form onSubmit={(e) => void save(e)} className="enter flex flex-col gap-4">
      <section className="nmfs-panel flex flex-col gap-4 p-5">
        <h2 className="font-medium">Créer un setup</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <SelectField label="À partir de" value={file.id} onChange={(e) => { setId(e.target.value); setChanged({}); setSaid(null) }}>
            {all.files.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.track})</option>)}
          </SelectField>
          <SelectField label="Circuit" value={track} onChange={(e) => setTrack(e.target.value)}>{all.tracks.map((t) => <option key={t}>{t}</option>)}</SelectField>
          <TextField label="Nom du nouveau setup" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {like ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>Enregistrer dans le jeu</Button>
            <p className="text-sm text-fg-2">{count === 0 ? 'Aucun réglage changé.' : `${count} réglage${count > 1 ? 's' : ''} changé${count > 1 ? 's' : ''}.`} Un nouveau fichier est créé : « {file.name} » reste tel quel.</p>
            {count > 0 && <Button variant="ghost" onClick={() => setChanged({})}>Tout remettre</Button>}
          </div>
        ) : <p className="max-w-prose text-sm text-flag">L'appli ne connaît pas encore les limites de cette voiture : elle les lit au garage. Charge ce setup dans le jeu, sors des stands une fois, et tu pourras le modifier ici.</p>}
        {said && <p role={said.ok ? 'status' : 'alert'} className={`max-w-prose text-sm ${said.ok ? 'text-pos' : 'text-neg'}`}>{said.text}</p>}
      </section>
      {notches.length > 0 && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {byGroup(notches).map((g) => (
            <Card key={g.title} title={g.title}>
              <ul className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                {g.settings.map(({ label: l, s }) => <li key={s.key}><span className="mb-1 block text-xs text-fg-2">{l}</span><Setting n={s} text={text} onChange={(v) => set(s, v)} /></li>)}
              </ul>
            </Card>
          ))}
          <Card title="Roues et suspension" className="lg:col-span-2">
            <label className="mb-3 flex min-h-10 w-fit items-center gap-2 text-sm text-fg-2"><input type="checkbox" className="size-4" checked={together} onChange={(e) => setTogether(e.target.checked)} />Changer la gauche et la droite ensemble</label>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="border-b border-line text-xs text-fg-2"><tr><th className="py-1 pr-4 text-left">Réglage</th>{WHEELS.map(([w, l]) => <th key={w} className="px-3 py-1 text-left">{l}</th>)}</tr></thead>
                <tbody>
                  {wheelRows(notches).map(({ name: row, wheels }) => (
                    <tr key={row} className="border-b border-line align-top">
                      <th scope="row" className="py-3 pr-4 text-left font-medium text-fg-2">{WHEEL_NAMES[row] ?? plain(row)}</th>
                      {WHEELS.map(([w]) => { const n = wheels.get(w); return <td key={w} className="min-w-48 px-3 py-3">{n && <Setting n={n} text={text} onChange={(v) => set(n, v)} />}</td> })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </form>
  )
}

export function Maker({ driven, game, from }: { driven: () => Promise<DrivenRun[]>; game: GameSource; from: KnownSetup | null }) {
  const { data, error, again } = useAsk(useCallback(async () => {
    const [runs, all] = await Promise.all([driven(), game.read()])
    return { runs, all }
  }, [driven, game]))
  if (error) return <Card title="Créer un setup"><Failed why="Les setups du jeu n'ont pas été lus." onRetry={again} /></Card>
  if (!data) return <Card title="Créer un setup"><Loading /></Card>
  if (!data.all) return <Card title="Créer un setup"><p className="text-fg-2">Le Mans Ultimate est introuvable sur ce PC.</p></Card>
  return <Editor all={data.all} runs={data.runs} from={from} game={game} onMade={again} />
}
