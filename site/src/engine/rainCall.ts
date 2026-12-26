// Tyre calls for rain: wets on a wet track, slicks on a drying one, warning before forecast rain.
import type { ForecastNode } from '../protocol'

export type RainAction = 'BOX_WETS' | 'BOX_SLICKS' | 'RAIN_SOON'

export interface RainCall {
  action: RainAction
  wetness: number
  etaSeconds?: number
  etaLaps?: number
  /** 0–1 */
  rainChance?: number
}

// shortcut: fixed crossover thresholds, tune per car/track once real wet races are logged
export const WET_CROSSOVER = 30 // % track wetness: slicks no longer the faster tyre
export const DRY_CROSSOVER = 15 // % track wetness: wets overheating, back to slicks
export const RAIN_LIKELY = 0.5 // forecast rain chance worth warning about

export interface RainParams {
  compound: string
  /** % */
  trackWetness: number
  /** 0–1 */
  rainIntensity: number
  forecast: ForecastNode[]
  elapsed: number
  sessionDuration: number
  lapTime: number
}

export const onRainTyres = (compound: string) => /WET|RAIN|INTER/i.test(compound)

const chance = (n: ForecastNode) => (n.rain_chance ?? 0) / 100

export function calculateRainCall(p: RainParams): RainCall | undefined {
  const wetness = p.trackWetness
  const onWets = onRainTyres(p.compound)
  const forecastUsable = p.forecast.length > 0 && p.sessionDuration > 0
  const position = forecastUsable ? p.elapsed / p.sessionDuration : 0
  // The node in force now: the last one already started.
  const current = forecastUsable ? p.forecast.reduce((cur, n, i) => (n.start_fraction <= position ? i : cur), -1) : -1

  if (!onWets && wetness >= WET_CROSSOVER) return { action: 'BOX_WETS', wetness }

  if (onWets) {
    const next = forecastUsable ? p.forecast[current + 1] : undefined
    const rainComing = next !== undefined && chance(next) >= RAIN_LIKELY
    if (wetness < DRY_CROSSOVER && p.rainIntensity < 0.05 && !rainComing) return { action: 'BOX_SLICKS', wetness }
    return undefined
  }

  if (!forecastUsable) return undefined
  for (let i = current + 1; i < p.forecast.length; i++) {
    const node = p.forecast[i]!
    if (chance(node) < RAIN_LIKELY) continue
    const etaSeconds = node.start_fraction * p.sessionDuration - p.elapsed
    return {
      action: 'RAIN_SOON',
      wetness,
      etaSeconds,
      etaLaps: p.lapTime > 0 ? Math.ceil(etaSeconds / p.lapTime) : undefined,
      rainChance: chance(node),
    }
  }
  return undefined
}
