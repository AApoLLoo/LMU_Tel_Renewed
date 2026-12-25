// The four tyres: each layer against its ideal temperature, how the pressure drifts, and what the wear leaves.
import { tyreWear, wearFromLaps } from '../../engine/tyreWear'
import { TYRE_WINDOW_C } from '../../engine/trends'
import { WAITING } from '../../format'
import type { WallData } from './useWall'

const WHEELS = ['Avant gauche', 'Avant droit', 'Arrière gauche', 'Arrière droit']
const LAYERS = ['surface', 'carcasse', 'cœur']

/** The surface has no verdict: it cools by 30 °C on every straight. */
const tone = (d: number, layer: string) => (layer === 'surface' ? 'text-fg-1' : d < -TYRE_WINDOW_C ? 'text-rain' : d > TYRE_WINDOW_C ? 'text-neg' : 'text-pos')
const signed = (v: number, digits = 0) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`

export function TyresCard({ wall }: { wall: WallData }) {
  const trends = wall.lap.tyres
  const wear = tyreWear(wearFromLaps(wall.state.laps))
  return (
    <section data-testid="tyres" className="nmfs-panel px-5 py-4">
      <div className="flex justify-between text-xs text-fg-3">
        <span>Pneus, écart à la température idéale</span>
        <span>{wear?.lapsLeft == null ? WAITING : `${wear.lapsLeft} tours restants`}</span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {WHEELS.map((name, w) => {
          const t = trends[w]
          const perLap = wear?.perLap[w]
          return (
            <div key={name} data-testid="wheel" aria-label={name} className="rounded-lg bg-ink-raised px-3 py-2">
              <div className="text-xs text-fg-3">{name}</div>
              <div className="mt-1 grid grid-cols-3 gap-1 text-center">
                {LAYERS.map((layer, k) => {
                  const d = t?.layersVsOptimal[k] ?? null
                  return (
                    <div key={layer}>
                      <div className={`font-mono font-bold ${d === null ? 'text-fg-3' : tone(d, layer)}`}>{d === null ? WAITING : `${signed(d)}°`}</div>
                      <div className="text-[11px] text-fg-3">{layer}</div>
                    </div>
                  )
                })}
              </div>
              <div className="mt-1 flex justify-between font-mono text-[11px] text-fg-2">
                <span title="Pression, pente par tour">{t?.pressurePerLap == null ? WAITING : `${signed(t.pressurePerLap, 1)} kPa/t`}</span>
                <span title="Usure par tour">{perLap == null ? WAITING : `${(perLap * 100).toFixed(1)} %/t`}</span>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
