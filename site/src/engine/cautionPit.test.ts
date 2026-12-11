import { calculateCautionPit } from './cautionPit';

// Base: 30 laps left, 2 L/lap -> 60 L needed, tank 100 L, 20 L on board.
// stopsNow = ceil((60-20)/100) = 1; stopsIfPitNow = 1 + ceil((60-100)/100) = 1 + 0 = 1 -> pitting adds nothing.
const base = {
    yellowFlagState: 4,
    onLeadLap: true,
    pitLoss: 40,
    lapsLeft: 30,
    fuelCurrent: 20,
    tankCapacity: 100,
    fuelCons: 2,
    useVE: false,
    veCurrent: 100,
    veCons: 0,
};

describe('calculateCautionPit', () => {
    it('returns undefined without a usable caution', () => {
        expect(calculateCautionPit({ ...base, yellowFlagState: 0 })).toBeUndefined();
        expect(calculateCautionPit({ ...base, yellowFlagState: -1 })).toBeUndefined();
        expect(calculateCautionPit({ ...base, yellowFlagState: 6 })).toBeUndefined();
        expect(calculateCautionPit({ ...base, yellowFlagState: 7 })).toBeUndefined();
    });

    it('waits while pits are closed', () => {
        for (const yellowFlagState of [1, 2]) {
            const r = calculateCautionPit({ ...base, yellowFlagState });
            expect(r).toMatchObject({ phase: 'CLOSED', action: 'WAIT', timeGain: 0 });
        }
    });

    it('waits when pits are lead-lap only and the car is a lap down', () => {
        const r = calculateCautionPit({ ...base, yellowFlagState: 3, onLeadLap: false });
        expect(r).toMatchObject({ phase: 'LEAD_LAP', action: 'WAIT', timeGain: 0 });
    });

    it('evaluates the stop when pits are lead-lap only and the car is on the lead lap', () => {
        const r = calculateCautionPit({ ...base, yellowFlagState: 3, onLeadLap: true });
        expect(r).toMatchObject({ phase: 'LEAD_LAP', action: 'PIT_NOW' });
    });

    it('pits now with half the green pit loss saved', () => {
        // pitLoss 40 * 0.5 = 20
        const r = calculateCautionPit(base);
        expect(r).toMatchObject({ phase: 'OPEN', action: 'PIT_NOW', timeGain: 20 });
    });

    it('also evaluates on the last caution lap (state 5)', () => {
        expect(calculateCautionPit({ ...base, yellowFlagState: 5 })?.action).toBe('PIT_NOW');
    });

    it('stays out when pitting now adds a stop', () => {
        // 60 laps left -> 120 L needed. stopsNow = ceil((120-30)/100) = 1;
        // stopsIfPitNow = 1 + ceil((120-100)/100) = 1 + 1 = 2 -> adds a stop.
        const r = calculateCautionPit({ ...base, lapsLeft: 60, fuelCurrent: 30 });
        expect(r).toMatchObject({ action: 'STAY_OUT', timeGain: 0, reason: 'S’arrêter maintenant ajoute un arrêt' });
    });

    it('stays out when no stop is needed', () => {
        // 10 laps -> 20 L needed, 30 L on board -> 0 stops.
        const r = calculateCautionPit({ ...base, lapsLeft: 10, fuelCurrent: 30 });
        expect(r).toMatchObject({ action: 'STAY_OUT', timeGain: 0, reason: 'Aucun arrêt nécessaire jusqu’au drapeau' });
    });

    it('stays out when no laps are left', () => {
        const r = calculateCautionPit({ ...base, lapsLeft: 0 });
        expect(r).toMatchObject({ action: 'STAY_OUT', reason: 'Aucun arrêt nécessaire jusqu’au drapeau' });
    });

    it('lets virtual energy decide the stop count', () => {
        // Fuel alone: 30 laps * 1 L = 30 L, 50 L on board -> 0 stops.
        const fuelOk = { ...base, fuelCons: 1, fuelCurrent: 50 };
        expect(calculateCautionPit(fuelOk)?.action).toBe('STAY_OUT');

        // Energy: 30 laps * 2 % = 60 %, 20 % left -> ceil(40/100) = 1 stop now;
        // after a full refill 1 + ceil((60-100)/100) = 1 -> same count, so pit.
        const ve = { ...fuelOk, useVE: true, veCurrent: 20, veCons: 2 };
        expect(calculateCautionPit(ve)).toMatchObject({ action: 'PIT_NOW', timeGain: 20 });

        // Energy 120 % needed (60 laps), 30 % left -> 1 stop now, but 1 + ceil(20/100) = 2 after a refill.
        const veTooLong = { ...ve, lapsLeft: 60, fuelCurrent: 200, veCurrent: 30 };
        expect(calculateCautionPit(veTooLong)).toMatchObject({ action: 'STAY_OUT', reason: 'S’arrêter maintenant ajoute un arrêt' });
    });

    it('ignores virtual energy when its consumption is not positive', () => {
        const r = calculateCautionPit({ ...base, fuelCons: 1, fuelCurrent: 50, useVE: true, veCurrent: 0, veCons: 0 });
        expect(r?.action).toBe('STAY_OUT');
    });
});
