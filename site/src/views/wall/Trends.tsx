// Gaps and pace, lap after lap: are we closing in, and are we really slower or only heavier.
import { fuelCorrectedPace } from '../../engine/trends'
import { lapTime } from '../../format'
import { Lines } from './Lines'
import type { WallData } from './useWall'

export function Trends({ wall }: { wall: WallData }) {
  const { history, state } = wall
  const pace = fuelCorrectedPace(state.laps, state.car?.fuel_l ?? 0)
  const gap = (l: { lap: number; gap: number }) => ({ x: l.lap, y: l.gap })
  return (
    <section data-testid="trends" className="nmfs-panel px-5 py-4">
      <h2 className="text-xs text-fg-3">Écarts, 10 derniers tours</h2>
      <Lines unit={(v) => `${v.toFixed(1)} s`} series={[
        { label: 'Écart avec la voiture devant', color: '#8fb0ff', points: history.gapsAhead.map(gap) },
        { label: 'Écart avec la voiture derrière', color: '#f2a65a', points: history.gapsBehind.map(gap) },
      ]} />
      <h2 className="mt-3 text-xs text-fg-3">Rythme du relais</h2>
      <Lines unit={lapTime} series={[
        { label: 'Temps au tour', color: '#7a8296', dashed: true, points: pace.map((p) => ({ x: p.lap, y: p.raw })) },
        { label: 'Rythme corrigé du carburant', color: '#4ade80', points: pace.map((p) => ({ x: p.lap, y: p.corrected })) },
      ]} />
    </section>
  )
}
