// Planned against actual, stint by stint: what each stint was expected to do when it started, what it did, and the cost.
import { Fragment, useState } from 'react'
import type { StintReview as Review } from '../../engine/stintReview'
import { lapTime, liters, percent, WAITING } from '../../format'
import { Card } from '../../ui/Card'

const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±')
const signed = (v: number, digits: number) => `${sign(v)}${Math.abs(v).toFixed(digits)}`
/** Lost time or extra use in red, gained in green. */
const tone = (v: number) => (v > 0 ? 'text-neg' : v < 0 ? 'text-pos' : 'text-fg-3')
/** Ratio to the plan as a signed percentage. */
const pctOf = (actual: number, planned: number) => (actual / planned - 1) * 100

/** The actual figure, with the plan and the gap under it. */
function Cell({ actual, plan, gap }: { actual: string; plan?: string | null; gap?: { value: number; text: string } | null }) {
  return (
    <td className="p-2 text-right font-mono">
      <div>{actual}</div>
      {plan != null && <div className="text-[11px] text-fg-3">prévu {plan}</div>}
      {gap && <div className={`text-[11px] ${tone(gap.value)}`}>{gap.text}</div>}
    </td>
  )
}

function Laps({ review }: { review: Review }) {
  return (
    <table aria-label={`Tours du relais ${review.index + 1}`} className="w-full text-xs">
      <tbody>
        {review.lapLines.map((l) => (
          <tr key={l.lap} className="border-t border-line">
            <td className="py-1 pl-2 text-fg-3">Tour {l.lap}</td>
            <td className="py-1 text-right font-mono">{lapTime(l.timeS)}</td>
            <td className={`py-1 text-right font-mono ${l.deltaS === null ? 'text-fg-3' : tone(l.deltaS)}`}>{l.deltaS === null ? WAITING : `${signed(l.deltaS, 1)} s`}</td>
            <td className="py-1 text-right font-mono text-fg-2">{l.fuelL === null || l.fuelL <= 0 ? WAITING : liters(l.fuelL, 2)}</td>
            <td className="py-1 pr-2 text-right text-fg-3">{[l.pit && 'stands', l.invalid && 'tour invalidé'].filter(Boolean).join(' · ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function StintReview({ reviews }: { reviews: Review[] }) {
  const [open, setOpen] = useState<number | null>(null)
  const showEnergy = reviews.some((r) => (r.vePerLap ?? 0) > 0 || (r.plan?.vePerLap ?? 0) > 0)
  const done = reviews.filter((r) => !r.running && r.plan)
  const balance = done.reduce((sum, r) => sum + (r.balanceS ?? 0), 0)
  const fuelDone = done.filter((r) => r.fuelPerLap !== null && r.plan!.fuelPerLap > 0)
  const fuel = fuelDone.length
    ? pctOf(fuelDone.reduce((s, r) => s + r.fuelPerLap! * r.laps, 0), fuelDone.reduce((s, r) => s + r.plan!.fuelPerLap * r.laps, 0))
    : null
  const columns = showEnergy ? 10 : 9
  return (
    <Card>
      <section data-testid="stint-review">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-medium">Prévu contre réel</h2>
          {done.length > 0 && (
            <span className="font-mono text-sm text-fg-2">Bilan des relais finis : {signed(balance, 0)} s sur le plan{fuel === null ? '' : ` · carburant ${signed(fuel, 1)} %`}</span>
          )}
        </div>
        <p className="mb-2 text-xs text-fg-3">
          Chaque relais est comparé à ce que le plan attendait de lui à son départ. Bilan positif : du temps perdu. Cliquer une ligne pour ses tours.
        </p>
        {reviews.length ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="border-b border-white/10 text-xs text-fg-3">
                <tr>
                  <th className="p-2 font-normal">#</th>
                  <th className="p-2 font-normal">Pilote</th>
                  <th className="p-2 text-right font-normal">Tours</th>
                  <th className="p-2 text-right font-normal" title="Médiane des tours valides hors stands">Rythme</th>
                  <th className="p-2 text-right font-normal">Carburant / tour</th>
                  {showEnergy && <th className="p-2 text-right font-normal">Énergie / tour</th>}
                  <th className="p-2 text-right font-normal" title="Temps à l'arrêt au stand qui termine le relais">Arrêt</th>
                  <th className="p-2 text-right font-normal">Usure / tour</th>
                  <th className="p-2 text-right font-normal">Tours invalidés</th>
                  <th className="p-2 text-right font-normal" title="Écart de rythme sur les tours courus, plus l'écart à l'arrêt">Bilan</th>
                </tr>
              </thead>
              <tbody>
                {reviews.map((r) => {
                  const p = r.plan
                  const n = r.index + 1
                  return (
                    <Fragment key={r.index}>
                      <tr aria-label={`Relais ${n} : prévu contre réel`} aria-expanded={open === r.index} onClick={() => setOpen(open === r.index ? null : r.index)}
                        className={`cursor-pointer border-b border-white/5 align-top hover:bg-white/5 ${r.running ? 'bg-blue-500/10' : ''}`}>
                        <td className="p-2 font-mono font-bold">{n}</td>
                        <td className="p-2">
                          <div className="font-medium">{r.driver}</div>
                          {r.running && <div className="text-[11px] text-blue-300">en cours</div>}
                          {!p && <div className="text-[11px] text-fg-3">pas de plan figé</div>}
                          {p && p.driver !== r.driver && <div className="text-[11px] text-flag">prévu {p.driver}</div>}
                        </td>
                        <Cell actual={String(r.laps)} plan={p && String(p.laps)}
                          gap={p && !r.running && r.laps !== p.laps ? { value: 0, text: `${signed(r.laps - p.laps, 0)} tours` } : null} />
                        <Cell actual={lapTime(r.paceS)} plan={p && lapTime(p.lapTime)}
                          gap={p && r.paceS !== null ? { value: r.paceS - p.lapTime, text: `${signed(r.paceS - p.lapTime, 1)} s/tour` } : null} />
                        <Cell actual={r.fuelPerLap === null ? WAITING : liters(r.fuelPerLap, 2)} plan={p && liters(p.fuelPerLap, 2)}
                          gap={p && r.fuelPerLap !== null && p.fuelPerLap > 0 ? { value: r.fuelPerLap - p.fuelPerLap, text: `${signed(pctOf(r.fuelPerLap, p.fuelPerLap), 1)} %` } : null} />
                        {showEnergy && (
                          <Cell actual={r.vePerLap === null ? WAITING : percent(r.vePerLap, 1)} plan={p && p.vePerLap > 0 ? percent(p.vePerLap, 1) : null}
                            gap={p && r.vePerLap !== null && p.vePerLap > 0 ? { value: r.vePerLap - p.vePerLap, text: `${signed(pctOf(r.vePerLap, p.vePerLap), 1)} %` } : null} />
                        )}
                        <Cell actual={r.running ? 'à venir' : r.stopS === null ? WAITING : `${r.stopS.toFixed(0)} s`} plan={p?.stopS == null ? null : `${p.stopS.toFixed(0)} s`}
                          gap={p?.stopS != null && r.stopS !== null ? { value: r.stopS - p.stopS, text: `${signed(r.stopS - p.stopS, 0)} s` } : null} />
                        <Cell actual={r.wearPctPerLap === null ? WAITING : `${r.wearPctPerLap.toFixed(1)} %`} />
                        <td className={`p-2 text-right font-mono ${r.invalid > 0 ? 'text-flag' : 'text-fg-3'}`}>{r.invalid}</td>
                        <td className={`p-2 text-right font-mono font-bold ${r.balanceS === null ? 'text-fg-3' : tone(r.balanceS)}`}>{r.balanceS === null ? WAITING : `${signed(r.balanceS, 0)} s`}</td>
                      </tr>
                      {open === r.index && (
                        <tr className="border-b border-white/5 bg-ink-raised/40">
                          <td colSpan={columns} className="p-2"><Laps review={r} /></td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="text-fg-2">Aucun relais couru pour l'instant</p>}
      </section>
    </Card>
  )
}
