import { describe, expect, it } from 'vitest';
import { INITIAL_GAME_STATE, processGameUpdate } from '../engine/gameUpdate';
import { demoPayload, demoSetup } from './demoRace';

const stateAt = (t: number) => processGameUpdate(processGameUpdate(INITIAL_GAME_STATE, demoSetup()), demoPayload(t));

describe('demo race', () => {
    it('feeds a running race through the real update path', () => {
        const s = stateAt(1200);
        expect(s.isRaceRunning).toBe(true);
        expect(s.trackName).toBe('Demo Circuit');
        expect(s.drivers).toHaveLength(3);
        expect(s.allVehicles.map(v => v.position).sort((a, b) => a! - b!)).toEqual([...Array(12)].map((_, i) => i + 1));
        expect(s.allVehicles.filter(v => v.is_player === 1)).toHaveLength(1);
        expect(s.telemetry.laps).toBeGreaterThan(10);
        expect(s.lapHistory).toHaveLength(s.telemetry.laps);
    });

    it('burns energy within a stint and refills after the stop', () => {
        const early = stateAt(300).telemetry;
        const later = stateAt(900).telemetry;
        expect(later.fuel.current).toBeLessThan(early.fuel.current);
        expect(later.VE.VEcurrent).toBeLessThan(early.VE.VEcurrent);
        for (const t of [0, 600, 1300, 5000]) {
            const { VEcurrent } = stateAt(t).telemetry.VE;
            expect(VEcurrent).toBeGreaterThan(0);
            expect(VEcurrent).toBeLessThanOrEqual(100);
        }
    });

    it('brings rain in the middle of the race', () => {
        expect(stateAt(600).isRain).toBe(false);
        expect(stateAt(3300).isRain).toBe(true);
    });
});
