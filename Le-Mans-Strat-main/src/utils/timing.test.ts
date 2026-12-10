import { describe, expect, it } from 'vitest';
import { formatTimingGap, lapSectors } from './timing';

describe('lapSectors', () => {
    const lastLap = { last_lap: 100, sectors_last: [30, 65] };

    it('shows the last full lap while in sector 1', () => {
        expect(lapSectors({ ...lastLap, sector: 1, sectors_cur: [0, 0] })).toEqual([
            { time: 30, currentLap: false },
            { time: 35, currentLap: false },
            { time: 35, currentLap: false },
        ]);
    });

    it('replaces sectors already done on the current lap', () => {
        expect(lapSectors({ ...lastLap, sector: 3, sectors_cur: [29, 63] })).toEqual([
            { time: 29, currentLap: true },
            { time: 34, currentLap: true },
            { time: 35, currentLap: false },
        ]);
    });

    it('returns null for unknown times (no lap completed yet)', () => {
        expect(lapSectors({ sector: 1, last_lap: -1, sectors_last: [-1, -1] }).map(s => s.time))
            .toEqual([null, null, null]);
    });
});

describe('formatTimingGap', () => {
    it('shows laps when the car is lapped', () => {
        expect(formatTimingGap(95.2, 2)).toBe('+2L');
    });
    it('shows seconds otherwise', () => {
        expect(formatTimingGap(12.34, 0)).toBe('+12.3');
        expect(formatTimingGap(0, 0)).toBe('-');
        expect(formatTimingGap(undefined)).toBe('');
    });
});
