import { describe, expect, it } from 'vitest';
import { INITIAL_GAME_STATE, processGameUpdate } from './gameUpdate';

type Doc = Parameters<typeof processGameUpdate>[1];

// A full 2 Hz + 5 s bridge update, as sent when every tier is due.
const fullUpdate: Doc = {
    sessionTimeRemainingSeconds: 3000,
    telemetry: {
        speed: 250, gear: 6, fuel: 42, fuelCapacity: 100,
        tires: { wear: [0.9, 0.8, 0.7, 0.6] },
    },
    scoring: {
        track: 'Le Mans', length: 13626,
        time: { current: 600, end: 3600, session: 'RACE' },
        weather: { wetness_path: [0, 0.3, 0], track_temp: 31 },
        vehicles: [{ id: 7, position: 3, is_player: 1, class: 'Hypercar' }],
        vehicle_data: { position: 3, classPosition: 2, in_pits: 0 },
    },
    rules: { my_status: { pits_open: false } },
    weather_det: { rain_intensity: 0.5, cloudiness: 0.9, ambient_temp: 18 },
} as unknown as Doc; // raw bridge payload, not GameState-shaped

// A 20 Hz update: own-car telemetry only (scoring/rules/weather not due).
const fastUpdate: Doc = {
    sessionTimeRemainingSeconds: 2999,
    telemetry: { speed: 180, gear: 4, fuel: 41.9 },
} as unknown as Doc; // raw bridge payload, not GameState-shaped

describe('processGameUpdate', () => {
    it('maps a full bridge update', () => {
        const s = processGameUpdate(INITIAL_GAME_STATE, fullUpdate);
        expect(s.telemetry.speed).toBe(250);
        expect(s.telemetry.fuel.current).toBe(42);
        expect(s.telemetry.fuel.max).toBe(100);
        expect(s.telemetry.tires).toEqual({ fl: 90, fr: 80, rl: 70, rr: 60 });
        expect(s.trackName).toBe('Le Mans');
        expect(s.trackWetness).toBeCloseTo(30);
        expect(s.weather).toBe('RAIN');
        expect(s.isRain).toBe(true);
        expect(s.airTemp).toBe(18);
        expect(s.telemetry.inGarage).toBe(true);
        expect(s.allVehicles).toHaveLength(1);
        expect(s.sessionTimeRemaining).toBe(3000);
    });

    it('prefers class position over overall position', () => {
        const s = processGameUpdate(INITIAL_GAME_STATE, fullUpdate);
        expect(s.position).toBe(2);
    });

    it('keeps slow-tier values when a fast-only update arrives', () => {
        const afterFull = processGameUpdate(INITIAL_GAME_STATE, fullUpdate);
        const s = processGameUpdate(afterFull, fastUpdate);

        expect(s.telemetry.speed).toBe(180);
        expect(s.telemetry.fuel.current).toBe(41.9);
        expect(s.sessionTimeRemaining).toBe(2999);

        expect(s.weather).toBe('RAIN');
        expect(s.isRain).toBe(true);
        expect(s.trackWetness).toBeCloseTo(30);
        expect(s.telemetry.inGarage).toBe(true);
        expect(s.allVehicles).toHaveLength(1);
        expect(s.trackName).toBe('Le Mans');
        expect(s.position).toBe(2);
    });

    it('uses the real garage-stall flag when the bridge sends it', () => {
        const inStall = processGameUpdate(INITIAL_GAME_STATE, {
            ...fullUpdate,
            rules: { my_status: { pits_open: true } },
            scoring: { ...(fullUpdate.scoring as object), vehicle_data: { in_garage_stall: 1 } },
        } as unknown as Doc);
        expect(inStall.telemetry.inGarage).toBe(true);

        const onTrack = processGameUpdate(inStall, {
            scoring: { vehicle_data: { in_garage_stall: 0 } },
            rules: { my_status: { pits_open: false } },
        } as unknown as Doc);
        expect(onTrack.telemetry.inGarage).toBe(false);
    });

    it('does not mutate the previous state', () => {
        const prev = structuredClone(INITIAL_GAME_STATE);
        processGameUpdate(prev, fullUpdate);
        expect(prev).toEqual(INITIAL_GAME_STATE);
    });
});

describe('processGameUpdate: caution and lap history', () => {
    const scoringUpdate = (laps: number, lastLap: number, flags = 0): Doc => ({
        scoring: {
            flags: { yellow_global: flags },
            vehicles: [{ id: 7, is_player: 1, pit_stops: 2 }],
            vehicle_data: { laps, last_lap: lastLap },
        },
    } as unknown as Doc);

    it('reads the yellow phase, with -1 (invalid) as no yellow', () => {
        expect(processGameUpdate(INITIAL_GAME_STATE, scoringUpdate(1, 100, -1)).yellowFlag).toBe(false);
        const s = processGameUpdate(INITIAL_GAME_STATE, scoringUpdate(1, 100, 4));
        expect(s.yellowFlag).toBe(true);
        expect(s.yellowFlagState).toBe(4);
    });

    it('records each completed lap once, with its stint', () => {
        let s = processGameUpdate(INITIAL_GAME_STATE, scoringUpdate(5, 101.5));
        s = processGameUpdate(s, scoringUpdate(5, 101.5)); // same lap again: not duplicated
        s = processGameUpdate(s, scoringUpdate(6, 102.0));
        expect(s.lapHistory.map(l => [l.lapNumber, l.lapTime, l.stint])).toEqual([[5, 101.5, 2], [6, 102.0, 2]]);
    });

    it('starts the history over when a new session restarts the lap count', () => {
        let s = processGameUpdate(INITIAL_GAME_STATE, scoringUpdate(30, 100));
        s = processGameUpdate(s, scoringUpdate(1, 110));
        expect(s.lapHistory.map(l => l.lapNumber)).toEqual([1]);
    });
});
