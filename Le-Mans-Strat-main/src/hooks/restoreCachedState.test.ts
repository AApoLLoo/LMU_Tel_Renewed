import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreCachedState } from './useRaceData';
import { INITIAL_GAME_STATE } from '../engine/gameUpdate';

const KEY = 'race_state_team-1';

describe('restoreCachedState', () => {
    beforeEach(() => {
        const store = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => store.set(k, v),
        });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => vi.unstubAllGlobals());

    it('applies a recent cache', () => {
        localStorage.setItem(KEY, JSON.stringify({ currentStint: 4, fuelCons: 3.2, _ts: Date.now() - 60_000 }));
        const s = restoreCachedState(INITIAL_GAME_STATE, KEY);
        expect(s.currentStint).toBe(4);
        expect(s.fuelCons).toBe(3.2);
        expect(s.trackName).toBe(INITIAL_GAME_STATE.trackName);
    });

    it('ignores a cache older than 2 hours', () => {
        localStorage.setItem(KEY, JSON.stringify({ currentStint: 4, _ts: Date.now() - 3 * 3600_000 }));
        expect(restoreCachedState(INITIAL_GAME_STATE, KEY)).toBe(INITIAL_GAME_STATE);
    });

    it('ignores a missing or corrupt cache', () => {
        expect(restoreCachedState(INITIAL_GAME_STATE, KEY)).toBe(INITIAL_GAME_STATE);
        localStorage.setItem(KEY, '{not json');
        expect(restoreCachedState(INITIAL_GAME_STATE, KEY)).toBe(INITIAL_GAME_STATE);
    });
});
