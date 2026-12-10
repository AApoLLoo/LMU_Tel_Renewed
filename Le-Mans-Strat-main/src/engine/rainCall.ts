import type { WeatherNode } from '../types';

export type RainAction = 'BOX_WETS' | 'BOX_SLICKS' | 'RAIN_SOON';

export interface RainCall {
    action: RainAction;
    wetness: number;
    etaSeconds?: number;
    etaLaps?: number;
    rainChance?: number;
}

// ponytail: fixed crossover thresholds, tune per car/track once real wet races are logged
export const WET_CROSSOVER = 30; // % track wetness: slicks no longer the faster tyre
export const DRY_CROSSOVER = 15; // % track wetness: wets overheating, back to slicks
export const RAIN_LIKELY = 0.5;  // forecast rain chance worth warning about

export function calculateRainCall(p: {
    compound: string;
    trackWetness: number;
    rainIntensity: number;
    forecast: WeatherNode[];
    elapsed: number;
    sessionDuration: number;
    lapTime: number;
}): RainCall | undefined {
    const wetness = p.trackWetness;
    const onWets = /WET|RAIN|INTER/i.test(p.compound);
    const forecastUsable = p.forecast.length > 0 && p.sessionDuration > 0;

    // ponytail: the bridge sends nodes without their start time, so we assume they are
    // evenly spaced over the session. Exact if the bridge forwards LMU's start_percent.
    const nodeLen = forecastUsable ? p.sessionDuration / p.forecast.length : 0;
    const current = forecastUsable ? Math.floor(p.elapsed / nodeLen) : -1;

    if (!onWets && wetness >= WET_CROSSOVER) return { action: 'BOX_WETS', wetness };

    if (onWets) {
        const next = forecastUsable ? p.forecast[current + 1] : undefined;
        const rainComing = next !== undefined && next.rain >= RAIN_LIKELY;
        if (wetness < DRY_CROSSOVER && p.rainIntensity < 0.05 && !rainComing) {
            return { action: 'BOX_SLICKS', wetness };
        }
        return undefined;
    }

    if (!forecastUsable) return undefined;
    for (let i = current + 1; i < p.forecast.length; i++) {
        const node = p.forecast[i];
        if (node.rain < RAIN_LIKELY) continue;
        const etaSeconds = i * nodeLen - p.elapsed;
        return {
            action: 'RAIN_SOON',
            wetness,
            etaSeconds,
            etaLaps: p.lapTime > 0 ? Math.ceil(etaSeconds / p.lapTime) : undefined,
            rainChance: node.rain,
        };
    }
    return undefined;
}
