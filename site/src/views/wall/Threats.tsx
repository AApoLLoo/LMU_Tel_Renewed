// Who threatens us: the class rivals nearest on track, when they will likely stop, and what that means for our stop.
import type { Confidence, ThreatKind } from '../../engine/rivals'
import { WAITING } from '../../format'
import type { WallData } from './useWall'

const READING: Record<ThreatKind, { text: string; tone: string }> = {
  undercut: { text: 'undercut possible', tone: 'text-pos' },
  undercut_risk: { text: 'risque d’undercut', tone: 'text-neg' },
  overcut: { text: 'overcut', tone: 'text-flag' },
  out_of_reach: { text: 'hors de portée', tone: 'text-fg-3' },
}
const CONFIDENCE: Record<Confidence, string> = { high: 'haute', medium: 'moyenne', low: 'basse' }

export function Threats({ wall }: { wall: WallData }) {
  const { rivals } = wall.lap
  return (
    <section data-testid="threats" className="nmfs-panel px-5 py-4">
      <h2 className="text-xs text-fg-3">Menaces de la classe</h2>
      {rivals.length ? (
        <table className="mt-2 w-full text-sm">
          <thead className="text-left text-xs text-fg-3">
            <tr><th className="font-normal">Voiture</th><th className="text-right font-normal">Écart</th><th className="text-right font-normal">Relais</th><th className="pl-3 font-normal">Arrêt probable</th></tr>
          </thead>
          <tbody>
            {rivals.map((r) => (
              <tr key={r.v.id} className="border-t border-line align-top">
                <td className="py-1.5 pr-2" title={r.v.vehicle}>
                  {r.v.driver || r.v.vehicle}
                  {wall.planned && <div className={`text-xs ${READING[r.threat].tone}`}>{READING[r.threat].text}</div>}
                </td>
                <td className="py-1.5 text-right font-mono">{r.gapS > 0 ? '+' : '−'}{Math.abs(r.gapS).toFixed(1)} s</td>
                <td className="py-1.5 text-right font-mono text-fg-2">{r.lapsSinceStop ?? WAITING} t.</td>
                <td className="py-1.5 pl-3">
                  {r.stop ? <>tour {r.stop.lap}<div className="text-xs text-fg-3">confiance {CONFIDENCE[r.stop.confidence]}</div></> : WAITING}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="mt-2 text-xs text-fg-3">Aucun rival de la classe en piste</p>}
      <p className="mt-2 text-xs text-fg-3">Écart positif : le rival est devant.{wall.planned && ' À portée : moins d’un arrêt plus 5 s.'}</p>
    </section>
  )
}
