import type { ForecastNode } from '../protocol'
import { calculateRainCall } from './rainCall'

// Evenly spread nodes, rain chance 0–1 as the old tests wrote it (LMU sends 0–100).
const forecastOf = (rains: number[]): ForecastNode[] =>
  rains.map((rain, k) => ({ start_fraction: k / rains.length, sky: null, temp_c: 20, rain_chance: rain * 100, humidity: null, wind_kmh: null, wind_direction: null }))
const dryForecast = forecastOf([0, 0, 0, 0, 0])

const base = {
  compound: 'Medium',
  trackWetness: 0,
  rainIntensity: 0,
  forecast: dryForecast,
  elapsed: 0,
  sessionDuration: 5 * 3600,
  lapTime: 100,
}

describe('calculateRainCall', () => {
  it('calls wets for slicks on a wet track', () => {
    expect(calculateRainCall({ ...base, trackWetness: 45 })).toEqual({ action: 'BOX_WETS', wetness: 45 })
  })

  it('does not call wets on a damp track below the crossover', () => {
    expect(calculateRainCall({ ...base, trackWetness: 20 })?.action).not.toBe('BOX_WETS')
  })

  it('calls slicks for wets on a drying track with a dry forecast', () => {
    const call = calculateRainCall({ ...base, compound: 'Wet', trackWetness: 10 })
    expect(call).toEqual({ action: 'BOX_SLICKS', wetness: 10 })
  })

  it('calls slicks when there is no next forecast node', () => {
    const call = calculateRainCall({ ...base, compound: 'Wet', trackWetness: 10, forecast: [], sessionDuration: 0 })
    expect(call?.action).toBe('BOX_SLICKS')
  })

  it('stays on wets when it is still raining', () => {
    expect(calculateRainCall({ ...base, compound: 'Wet', trackWetness: 10, rainIntensity: 0.3 })).toBeUndefined()
  })

  it('stays on wets when rain is forecast next', () => {
    const forecast = forecastOf([0, 0.8, 0, 0, 0])
    expect(calculateRainCall({ ...base, compound: 'Wet', trackWetness: 10, forecast })).toBeUndefined()
  })

  it('warns about coming rain with eta in seconds and laps', () => {
    // 5 nodes over 5 h -> 1 h each; elapsed 30 min is in node 0; node 2 starts at 2 h
    const forecast = forecastOf([0, 0.2, 0.7, 0, 0])
    expect(calculateRainCall({ ...base, forecast, elapsed: 1800 })).toEqual({
      action: 'RAIN_SOON', wetness: 0, etaSeconds: 5400, etaLaps: 54, rainChance: 0.7,
    })
  })

  it('rain_uses_start_fraction', () => {
    // Uneven nodes: the rainy one starts at 80 % of 5 h = 4 h.
    const forecast: ForecastNode[] = [
      { start_fraction: 0, sky: null, temp_c: 20, rain_chance: 0, humidity: null, wind_kmh: null, wind_direction: null },
      { start_fraction: 0.1, sky: null, temp_c: 20, rain_chance: 10, humidity: null, wind_kmh: null, wind_direction: null },
      { start_fraction: 0.8, sky: null, temp_c: 18, rain_chance: 90, humidity: null, wind_kmh: null, wind_direction: null },
    ]
    expect(calculateRainCall({ ...base, forecast, elapsed: 3600 })).toMatchObject({ action: 'RAIN_SOON', etaSeconds: 3 * 3600, rainChance: 0.9 })
    // At 4 h 30 the rainy node is the current one, not a coming one.
    expect(calculateRainCall({ ...base, forecast, elapsed: 4.5 * 3600 })).toBeUndefined()
  })

  it('omits laps when lap time is unknown', () => {
    const forecast = forecastOf([0, 0.7, 0, 0, 0])
    const call = calculateRainCall({ ...base, forecast, lapTime: 0 })
    expect(call?.etaLaps).toBeUndefined()
  })

  it('ignores rain in the current or past nodes', () => {
    const forecast = forecastOf([0.9, 0, 0, 0, 0])
    expect(calculateRainCall({ ...base, forecast, elapsed: 600 })).toBeUndefined()
  })

  it('returns undefined without a forecast', () => {
    expect(calculateRainCall({ ...base, forecast: [] })).toBeUndefined()
  })

  it.each(['Rain', 'wet', 'Inter'])('detects %s as a wet compound', (compound) => {
    // on wets, a wet track never triggers BOX_WETS
    expect(calculateRainCall({ ...base, compound, trackWetness: 80 })).toBeUndefined()
  })
})
