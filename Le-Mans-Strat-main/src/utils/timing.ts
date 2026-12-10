import type { RawVehicle } from '../types';

export interface SectorTime {
    time: number | null;
    currentLap: boolean; // true: done on the lap in progress, false: from the last completed lap
}

const positive = (t: number): number | null => (Number.isFinite(t) && t > 0 ? t : null);

/**
 * S1/S2/S3 for the timing table. LMU gives sector times cumulative (S1, S1+S2) plus the lap time.
 * Sectors already completed on the lap in progress replace those of the last completed lap.
 */
export const lapSectors = (
    v: Pick<RawVehicle, 'sector' | 'sectors_cur' | 'sectors_last' | 'last_lap'>
): SectorTime[] => {
    const [last1 = 0, last2Cum = 0] = v.sectors_last ?? [];
    const [cur1 = 0, cur2Cum = 0] = v.sectors_cur ?? [];
    const lastLap = v.last_lap ?? 0;
    const sector = v.sector ?? 1;

    const fromLast = [
        positive(last1),
        last1 > 0 ? positive(last2Cum - last1) : null,
        last2Cum > 0 ? positive(lastLap - last2Cum) : null,
    ];
    const s1Done = sector >= 2 && cur1 > 0;
    const s2Done = sector === 3 && cur2Cum > cur1 && cur1 > 0;

    return [
        s1Done ? { time: positive(cur1), currentLap: true } : { time: fromLast[0], currentLap: false },
        s2Done ? { time: positive(cur2Cum - cur1), currentLap: true } : { time: fromLast[1], currentLap: false },
        { time: fromLast[2], currentLap: false },
    ];
};

export const formatTimingGap = (gap?: number, lapsBehind = 0): string => {
    if (lapsBehind > 0) return `+${lapsBehind}L`;
    if (gap === undefined || gap === null) return '';
    if (gap === 0) return '-';
    return `+${gap.toFixed(1)}`;
};
