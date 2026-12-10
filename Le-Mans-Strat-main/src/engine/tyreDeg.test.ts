import { describe, it, expect } from 'vitest';
import { splitTyreStints } from './tyreDeg';
import type { LapData } from '../types';

const lap = (lapNumber: number, over: Partial<LapData> = {}): LapData => ({
    lapNumber,
    lapTime: 100,
    fuelUsed: 3,
    veUsed: 1,
    tireWearFL: 100 - lapNumber,
    tireWearRL: 100 - lapNumber,
    driverName: 'A',
    compound: 'Medium',
    ...over,
});

describe('splitTyreStints', () => {
    it('splits on a change of the stint field', () => {
        const history = [
            lap(1, { stint: 0 }), lap(2, { stint: 0 }),
            lap(3, { stint: 1 }), lap(4, { stint: 1 }), lap(5, { stint: 1 }),
        ];
        const stints = splitTyreStints(history);
        expect(stints.map(s => s.stint)).toEqual([1, 2]);
        expect(stints.map(s => s.laps.length)).toEqual([2, 3]);
        expect(stints[1].laps.map(l => l.age)).toEqual([1, 2, 3]);
    });

    it('splits on a wear jump when stint is missing', () => {
        const history = [
            lap(1, { tireWearFL: 80 }), lap(2, { tireWearFL: 78 }),
            lap(3, { tireWearFL: 100 }), lap(4, { tireWearFL: 98 }),
        ];
        const stints = splitTyreStints(history);
        expect(stints.map(s => s.laps.length)).toEqual([2, 2]);
    });

    it('splits on a compound change and takes compound/driver from the first lap', () => {
        const history = [
            lap(1, { tireWearFL: 90 }), lap(2, { tireWearFL: 89 }),
            lap(3, { tireWearFL: 88, compound: 'Hard', driverName: 'B' }),
            lap(4, { tireWearFL: 87, compound: 'Hard', driverName: 'B' }),
        ];
        const stints = splitTyreStints(history);
        expect(stints).toHaveLength(2);
        expect(stints[0].compound).toBe('Medium');
        expect(stints[1].compound).toBe('Hard');
        expect(stints[1].driverName).toBe('B');
    });

    it('skips laps with a non-positive lap time', () => {
        const history = [lap(1), lap(2, { lapTime: 0 }), lap(3, { lapTime: -1 }), lap(4)];
        const stints = splitTyreStints(history);
        expect(stints).toHaveLength(1);
        expect(stints[0].laps.map(l => l.age)).toEqual([1, 2]);
    });

    it('computes the slope ignoring out-lap, in-lap and traffic laps', () => {
        const times = Array.from({ length: 12 }, (_, i) => 100 + 0.1 * (i + 1));
        times[0] += 5;  // out-lap
        times[5] += 10; // traffic lap
        times[11] += 8; // in-lap
        const first = times.map((lapTime, i) => lap(i + 1, { stint: 0, lapTime, tireWearFL: 100 - i }));
        const second = [lap(13, { stint: 1, tireWearFL: 100 })];
        const stints = splitTyreStints([...first, ...second]);
        expect(stints[0].slope).toBeCloseTo(0.1, 6);
    });

    it('keeps the last lap of the final stint (not an in-lap)', () => {
        const history = Array.from({ length: 6 }, (_, i) =>
            lap(i + 1, { stint: 0, lapTime: 100 + 0.2 * (i + 1) }));
        expect(splitTyreStints(history)[0].slope).toBeCloseTo(0.2, 6);
    });

    it('returns a null slope with too few usable laps', () => {
        const history = Array.from({ length: 4 }, (_, i) => lap(i + 1, { stint: 0 }));
        // 4 laps -> out-lap removed -> 3 points
        expect(splitTyreStints(history)[0].slope).toBeNull();
    });
});
