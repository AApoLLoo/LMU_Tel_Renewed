// The Strategy view's alert column: each card shows only when it has something to say.
import { duration, lapTime, liters, percent, sectorTime, seconds, WAITING } from '../../format'
import type { CautionAction, CautionPhase, CautionPitCall } from '../../engine/cautionPit'
import type { DriverPace } from '../../engine/driverPace'
import type { DriveTimeRow } from '../../engine/driveTime'
import type { RainCall } from '../../engine/rainCall'
import type { DriverSectors } from '../../engine/sectors'
import { WORN_OUT } from '../../engine/tyreWear'
import type { TyreStint } from '../../engine/tyreDeg'
import { Card } from '../../ui/Card'

const card = 'shrink-0'

const PHASE: Record<CautionPhase, string> = { CLOSED: 'stands fermés', LEAD_LAP: 'tour du leader seulement', OPEN: 'stands ouverts' }
const ACTION: Record<CautionAction, { title: string; text: string }> = {
  PIT_NOW: { title: 'Box maintenant', text: 'text-pos' },
  WAIT: { title: 'Se tenir prêt', text: 'text-flag' },
  STAY_OUT: { title: 'Rester en piste', text: 'text-fg-1' },
}

export function CautionPitCard({ call }: { call: CautionPitCall }) {
  const style = ACTION[call.action]
  return (
    <Card className={card} variant="alert" title={`Neutralisation · ${PHASE[call.phase]}`}>
      <div className={`text-3xl font-bold italic ${style.text}`}>{style.title}</div>
      {call.action === 'PIT_NOW' && <div className="text-sm font-bold text-pos">+{seconds(call.timeGain, 0)} sur un arrêt sous vert</div>}
      <div className="text-sm text-fg-2">{call.reason}</div>
    </Card>
  )
}

export function RainCallCard({ call }: { call: RainCall }) {
  const wet = `${call.wetness.toFixed(0)} %`
  const view =
    call.action === 'BOX_WETS' ? { title: 'Box, pneus pluie', detail: `Piste mouillée à ${wet}`, text: 'text-rain' }
      : call.action === 'BOX_SLICKS' ? { title: 'Retour aux slicks', detail: `Piste qui sèche · ${wet} mouillée`, text: 'text-flag' }
        : {
            title: `Pluie ${Math.round((call.rainChance ?? 0) * 100)} %`,
            detail: `dans ~${duration(call.etaSeconds ?? 0)}${call.etaLaps !== undefined ? ` (~${call.etaLaps} tours)` : ''}`,
            text: 'text-rain',
          }
  return (
    <Card className={card} variant={call.action === 'RAIN_SOON' ? 'default' : 'alert'} title="Pneus et météo">
      <div className={`text-2xl font-bold italic ${view.text}`}>{view.title}</div>
      <div className="text-sm text-fg-2">{view.detail}</div>
    </Card>
  )
}

const hm = (s: number) => duration(Math.max(0, s))

export function DriveTimeCard({ rows, minAtRisk, maxSeconds }: { rows: DriveTimeRow[]; minAtRisk: boolean; maxSeconds: number }) {
  if (!rows.length) return null
  const base = maxSeconds > 0 ? maxSeconds : Math.max(...rows.map((r) => r.driven), 1)
  return (
    <Card className={card} variant={minAtRisk ? 'alert' : 'default'} title="Temps de conduite">
      {minAtRisk && <div className="mb-2 text-sm font-bold text-neg">Minimums plus atteignables</div>}
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.user} className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-sm">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: r.color }} />
              <span className={`truncate ${r.isActive ? 'font-bold text-fg-1' : 'text-fg-2'}`}>{r.user}</span>
              {r.isActive && <span className="rounded border border-pos/40 px-1 text-xs font-bold text-pos">en voiture</span>}
              <span className="ml-auto font-mono text-fg-1">{hm(r.driven)}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded bg-ink-raised">
              <div className="glide h-full" style={{ width: `${Math.min(100, (r.driven / base) * 100)}%`, backgroundColor: r.color }} />
            </div>
            {r.status === 'NEAR_MAX' && <span className="text-xs font-bold text-flag">encore {hm(r.toMax ?? 0)} avant le max</span>}
            {r.status === 'OVER_MAX' && <span className="text-xs font-bold text-neg">max dépassé</span>}
            {r.status === 'NEEDS_TIME' && <span className="text-xs text-fg-2">doit encore rouler {hm(r.toMin)}</span>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function TyreDegCard({ stints }: { stints: TyreStint[] }) {
  const shown = stints.slice(-4)
  if (!shown.length) return null
  return (
    <Card className={card} title="Usure des pneus">
      <ul className="flex flex-col gap-1 text-sm">
        {shown.map((s) => (
          <li key={s.stint} className="flex justify-between gap-2 text-fg-2">
            <span>Relais pneus {s.stint} · {s.driver}{s.compound ? ` · ${s.compound}` : ''}</span>
            <span className="font-mono text-fg-1">{s.slope === null ? 'trop peu de tours' : `${s.slope >= 0 ? '+' : ''}${s.slope.toFixed(2)} s/tour`}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

const WHEEL = ['AVG', 'AVD', 'ARG', 'ARD']

export function TyreWearCard({ wear, shortfall }: { wear: { perLap: (number | null)[]; lapsLeft: number | null } | null; shortfall: number | null }) {
  if (!wear) return null
  return (
    <Card className={card} variant={shortfall !== null ? 'alert' : 'default'} title="Usure par tour" data-testid="tyre-wear">
      {shortfall !== null && <div className="mb-2 text-sm font-bold text-neg">Le plan garde ces pneus trop longtemps : il manque ≈ {shortfall} tours</div>}
      <div className="grid grid-cols-4 gap-1 text-center text-sm">
        {wear.perLap.map((r, i) => (
          <div key={i}>
            <div className="text-xs font-bold text-fg-3">{WHEEL[i]}</div>
            <div className="font-mono text-fg-1">{r === null ? WAITING : percent(r * 100, 1)}</div>
          </div>
        ))}
      </div>
      <div className="mt-2 text-sm text-fg-2">
        {wear.lapsLeft === null ? 'usure trop faible pour estimer' : `≈ ${wear.lapsLeft} tours avant ${WORN_OUT * 100} % restants`}
      </div>
    </Card>
  )
}

export function SectorsCard({ rows }: { rows: DriverSectors[] }) {
  if (!rows.length) return null
  const none = rows.every((r) => r.best.every((b) => b === null))
  // Best of the team per sector, highlighted.
  const top = [0, 1, 2].map((i) => Math.min(...rows.map((r) => r.best[i] ?? Infinity)))
  return (
    <Card className={card} title="Secteurs par pilote" data-testid="sectors">
      {none ? <p className="text-sm text-fg-2">pas encore de secteurs</p> : (
        <table className="w-full font-mono text-sm tabular-nums">
          <thead className="text-xs text-fg-3">
            <tr><th className="text-left font-sans">Pilote</th><th>S1</th><th>S2</th><th>S3</th><th title="Somme des meilleurs secteurs">Idéal</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.driver} className="text-fg-1">
                <td className="truncate font-sans">{r.driver}</td>
                {r.best.map((b, i) => <td key={i} className={`text-right ${b !== null && b === top[i] ? 'text-best' : ''}`}>{sectorTime(b)}</td>)}
                <td className="text-right text-fg-1">{sectorTime(r.theoretical)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}

export function DriverPaceCard({ rows }: { rows: DriverPace[] }) {
  if (!rows.length) return null
  const fastest = Math.min(...rows.map((r) => r.avg ?? Infinity))
  const energy = rows.some((r) => r.vePerLap !== null)
  return (
    <Card title="Comparaison des pilotes" data-testid="driver-pace">
      <div className="overflow-x-auto">
        <table className="w-full font-mono text-sm tabular-nums">
          <thead className="text-xs text-fg-3">
            <tr>
              <th className="text-left font-sans">Pilote</th>
              <th className="text-right" title="Tours valides hors stands">Tours</th>
              <th className="text-right">Moyenne</th>
              <th className="text-right">Meilleur</th>
              <th className="text-right" title="Écart type des tours : plus c'est bas, plus le pilote est régulier">Régularité</th>
              <th className="text-right">Carb./tour</th>
              {energy && <th className="text-right">Énergie/tour</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.driver} className="text-fg-1">
                <td className="truncate font-sans">{r.driver}</td>
                <td className="text-right">{r.laps}</td>
                <td className={`text-right ${r.avg !== null && r.avg === fastest ? 'text-best' : 'text-fg-1'}`}>{lapTime(r.avg)}</td>
                <td className="text-right">{lapTime(r.best)}</td>
                <td className="text-right">{r.spread === null ? WAITING : `± ${seconds(r.spread, 2)}`}</td>
                <td className="text-right">{liters(r.fuelPerLap, 2)}</td>
                {energy && <td className="text-right">{r.vePerLap === null ? WAITING : percent(r.vePerLap * 100, 1)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
