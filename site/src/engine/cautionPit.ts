import { stopsFor } from './strategyEngine';

export type CautionPhase = 'CLOSED' | 'LEAD_LAP' | 'OPEN';
export type CautionAction = 'WAIT' | 'PIT_NOW' | 'STAY_OUT';
export interface CautionPitCall {
    phase: CautionPhase;
    action: CautionAction;
    timeGain: number;
    reason: string;
}

// shortcut: flat share of the green-flag pit loss saved under caution; tune per track once real cautions are logged
export const CAUTION_SAVING = 0.5;

export interface CautionPitParams {
    yellowFlagState: number; // LMU/rF2 mYellowFlagState: -1 invalid, 0 none, 1 pending, 2 pits closed, 3 lead-lap only, 4 pits open, 5 last caution lap, 6 resume, 7 race halt
    onLeadLap: boolean;
    pitLoss: number; // s lost by a stop under green
    lapsLeft: number;
    fuelCurrent: number;
    tankCapacity: number;
    fuelCons: number; // L/lap
    useVE: boolean;
    veCurrent: number; // %, capacity is 100
    veCons: number; // %/lap
}

const call = (phase: CautionPhase, action: CautionAction, reason: string, timeGain = 0): CautionPitCall =>
    ({ phase, action, timeGain, reason });

// Pit now only if it does not add a stop overall; the stop itself is cheaper than under green.
function evaluateOpen(phase: CautionPhase, p: CautionPitParams): CautionPitCall {
    const noStop = call(phase, 'STAY_OUT', 'Aucun arrêt nécessaire jusqu’au drapeau');
    if (p.lapsLeft <= 0) return noStop;

    const useVE = p.useVE && p.veCons > 0;
    const stopsNow = Math.max(
        stopsFor(p.lapsLeft, p.fuelCurrent, p.tankCapacity, p.fuelCons),
        useVE ? stopsFor(p.lapsLeft, p.veCurrent, 100, p.veCons) : 0,
    );
    if (stopsNow === 0) return noStop;

    // Full refill now, then whatever is still needed from a full tank / full energy.
    const stopsIfPitNow = 1 + Math.max(
        stopsFor(p.lapsLeft, p.tankCapacity, p.tankCapacity, p.fuelCons),
        useVE ? stopsFor(p.lapsLeft, 100, 100, p.veCons) : 0,
    );
    if (stopsIfPitNow > stopsNow) return call(phase, 'STAY_OUT', 'S’arrêter maintenant ajoute un arrêt');

    return call(phase, 'PIT_NOW', 'Arrêt moins coûteux que sous drapeau vert', p.pitLoss * CAUTION_SAVING);
}

export function calculateCautionPit(p: CautionPitParams): CautionPitCall | undefined {
    switch (p.yellowFlagState) {
        case 1:
        case 2:
            return call('CLOSED', 'WAIT', 'Stands fermés : se tenir prêt');
        case 3:
            return p.onLeadLap
                ? evaluateOpen('LEAD_LAP', p)
                : call('LEAD_LAP', 'WAIT', 'Stands ouverts aux voitures du tour du leader seulement');
        case 4:
        case 5:
            return evaluateOpen('OPEN', p);
        default:
            return undefined; // no caution (<= 0), resume (6) or race halt (7): too late to benefit
    }
}
