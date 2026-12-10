import type { LapData } from '../types';

export interface TyreStint {
    stint: number; // 1-based display index
    compound: string;
    driverName: string;
    laps: { age: number; lapTime: number }[];
    slope: number | null; // seconds lost per lap of tyre age
}

const WEAR_JUMP_PCT = 5;
const SLOW_LAP_FACTOR = 1.07;
const MIN_SLOPE_POINTS = 4;

// ponytail: a fuel-only stop with no tyre change also starts a new stint when `stint` is used; good enough.
function startsNewStint(prev: LapData, cur: LapData): boolean {
    if (prev.stint !== undefined && cur.stint !== undefined) {
        if (prev.stint !== cur.stint) return true;
    } else if (Math.abs(cur.tireWearFL - prev.tireWearFL) > WEAR_JUMP_PCT) {
        return true;
    }
    return prev.compound !== cur.compound;
}

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function linearSlope(points: { age: number; lapTime: number }[]): number {
    const n = points.length;
    const meanX = points.reduce((s, p) => s + p.age, 0) / n;
    const meanY = points.reduce((s, p) => s + p.lapTime, 0) / n;
    const num = points.reduce((s, p) => s + (p.age - meanX) * (p.lapTime - meanY), 0);
    const den = points.reduce((s, p) => s + (p.age - meanX) ** 2, 0);
    return num / den;
}

function stintSlope(laps: TyreStint['laps'], hasNextStint: boolean): number | null {
    // Drop the out-lap (age 1) and, if the car pits next, the in-lap.
    const usable = laps.filter(l => l.age >= 2).slice(0, hasNextStint ? -1 : undefined);
    if (usable.length === 0) return null;
    // Drop traffic / yellow laps relative to the median pace.
    const limit = median(usable.map(l => l.lapTime)) * SLOW_LAP_FACTOR;
    const clean = usable.filter(l => l.lapTime <= limit);
    return clean.length < MIN_SLOPE_POINTS ? null : linearSlope(clean);
}

export function splitTyreStints(history: LapData[]): TyreStint[] {
    const groups: LapData[][] = [];
    let prev: LapData | null = null;
    for (const lap of history) {
        if (lap.lapTime <= 0) continue;
        if (prev === null || startsNewStint(prev, lap)) groups.push([]);
        groups[groups.length - 1].push(lap);
        prev = lap;
    }
    return groups.map((group, i) => {
        const laps = group.map((l, idx) => ({ age: idx + 1, lapTime: l.lapTime }));
        return {
            stint: i + 1,
            compound: group[0].compound,
            driverName: group[0].driverName,
            laps,
            slope: stintSlope(laps, i < groups.length - 1),
        };
    });
}
