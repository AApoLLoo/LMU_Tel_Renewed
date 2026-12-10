import type { StrategyData, Stint, Driver, StintConfig, RawVehicle } from '../types';
import { PIT_LANE_LOSS, DEFAULT_STATIONARY_TIME, DEFAULT_LAP_TIME, MAX_STINTS_LOOKAHEAD } from '../constants';
import { getSafeDriver } from '../utils/helpers';
import { isHybridCategory } from '../utils/carClasses';

export interface StrategyInput {
    // Telemetry
    currentLap: number;
    carCategory: string;
    fuelCurrent: number;
    fuelMax: number;
    fuelAvgCons: number;
    veAvgCons: number;
    veLastLapCons: number;
    strategyEstPitTime: number;

    // Race state
    currentStint: number;
    raceTimeRemaining: number;
    avgLapTimeSeconds: number;
    leaderLaps: number;
    leaderAvgLapTime: number;
    activeDriverId: number | string;
    sessionMode: StrategySessionMode;

    // Configuration
    drivers: Driver[];
    stintConfig: Record<string, StintConfig>;
    // Legacy fallback only. Source of truth is stintConfig[idx].driverId.
    stintAssignments?: Record<string, number | string>;
    stintNotes: Record<string, string | number>;
    fuelCons: number;
    veCons: number;
    tankCapacity: number;
    manualFuelTarget?: number | null;
    manualVETarget?: number | null;

    // Team flags
    isHypercar: boolean;
    isLMGT3: boolean;

    // Vehicles for pit prediction
    allVehicles: RawVehicle[];
    trackLength?: number; // m, enables the exact pit-exit prediction
    veCurrent?: number; // % of virtual energy left in the car
}

type ComputedStint = Stint & {
    driverSource?: 'config' | 'legacy' | 'auto';
};

type StrategySessionMode = 'RACE' | 'QUALIFY' | 'PRACTICE' | 'UNKNOWN';

export function calculateStrategy(input: StrategyInput): StrategyData {
    const {
        currentLap, carCategory, fuelCurrent, fuelMax, fuelAvgCons, veAvgCons, veLastLapCons,
        strategyEstPitTime,
        currentStint: currentStintIndex, raceTimeRemaining, avgLapTimeSeconds,
        leaderLaps, leaderAvgLapTime, activeDriverId, sessionMode,
        drivers, stintConfig, stintAssignments = {}, stintNotes,
        fuelCons, veCons, tankCapacity: configTankCapacity,
        manualFuelTarget, manualVETarget,
        isHypercar,
        allVehicles,
        trackLength = 0,
        veCurrent = 0
    } = input;

    // 1. CIBLES DE COURSE
    let totalLapsTarget = 300;
    const leaderAvg = leaderAvgLapTime || DEFAULT_LAP_TIME;
    const myAvg = avgLapTimeSeconds > 0 ? avgLapTimeSeconds : DEFAULT_LAP_TIME;

    const activeFuelCons = Math.max(0.1, fuelAvgCons || fuelCons);
    const tankCapacity = Math.max(1, fuelMax || configTankCapacity);
    const maxLapsFuel = Math.floor(tankCapacity / activeFuelCons);
    const isRaceSession = sessionMode === 'RACE';

    if (isRaceSession) {
        if (leaderLaps > 0 && leaderAvg > 0) {
            totalLapsTarget = Math.floor(leaderLaps + (raceTimeRemaining / leaderAvg));
        } else if (currentLap > 0) {
            totalLapsTarget = Math.floor(currentLap + (raceTimeRemaining / myAvg));
        }
    } else {
        const timedLaps = raceTimeRemaining > 0 ? Math.ceil(raceTimeRemaining / myAvg) : maxLapsFuel;
        const lookaheadLaps = Math.max(1, Math.min(timedLaps, maxLapsFuel * 2));
        totalLapsTarget = Math.max(currentLap + 1, currentLap + lookaheadLaps);
    }

    // 2. DÉTECTION HYBRIDE / VE
    const isHybridCar = isHybridCategory(carCategory);
    const useVE = isHybridCar || isHypercar || veLastLapCons > 0.1 || veAvgCons > 0.1;

    // 3. CONSOMMATIONS
    const activeVECons = useVE ? Math.max(0.1, veAvgCons || veCons) : 0;

    const stints: ComputedStint[] = [];

    const resolveConfiguredDriver = (idx: number): { driverId?: number | string; source: 'config' | 'legacy' | 'auto' } => {
        const cfgDriverId = stintConfig[idx]?.driverId;
        if (cfgDriverId !== undefined && cfgDriverId !== null && cfgDriverId !== '') {
            return { driverId: cfgDriverId, source: 'config' };
        }

        const legacyDriverId = (stintAssignments as Record<string, number | string | undefined>)[String(idx)];
        if (legacyDriverId !== undefined && legacyDriverId !== null && legacyDriverId !== '') {
            return { driverId: legacyDriverId, source: 'legacy' };
        }

        return { driverId: undefined, source: 'auto' };
    };

    const resolveAutoDriverId = (prevDriverId: number | string | undefined): number | string | undefined => {
        if (!drivers.length) return undefined;
        const prevIdx = drivers.findIndex(d => d.id === prevDriverId);
        if (prevIdx < 0) return drivers[0]?.id;
        return drivers[(prevIdx + 1) % drivers.length]?.id;
    };

    // A. Relais Passés
    for (let i = 0; i < currentStintIndex; i++) {
        const config = stintConfig[i] || {};
        const resolved = resolveConfiguredDriver(i);
        const driverId = resolved.driverId ?? resolveAutoDriverId(i > 0 ? stints[i - 1]?.driverId : activeDriverId);
        const d = getSafeDriver(drivers.find(drv => drv.id === driverId));
        stints.push({
            id: i, stopNum: i + 1, startLap: 0, endLap: 0, lapsCount: 0,
            fuel: "DONE", driver: d, driverId: d.id, tyres: config.tyres,
            driverSource: resolved.driverId ? resolved.source : 'auto',
            isCurrent: false, isNext: false, isDone: true,
            note: String(stintNotes[i + 1] || "")
        });
    }

    // B. Relais Actuel & Futurs
    let simulationLap = currentLap;
    let simIdx = currentStintIndex;

    while (simulationLap < totalLapsTarget) {
        const config = stintConfig[simIdx] || {};

        const resolved = resolveConfiguredDriver(simIdx);
        let driverId = resolved.driverId;
        if (!driverId && simIdx === currentStintIndex) {
            driverId = activeDriverId; // the current stint is driven by whoever is in the car now
        } else if (!driverId && drivers.length > 0) {
            const prevStint = stints[stints.length - 1];
            const prevDriverId = prevStint ? prevStint.driverId : activeDriverId;
            driverId = resolveAutoDriverId(prevDriverId);
        }
        const d = getSafeDriver(drivers.find(drv => drv.id === driverId));

        // Ratio VE du relais (1.0 = normal, 0.9 = economy, 1.1 = push).
        // Ratio fuel/VE: fuel = VE * ratio (ex: 100 * 0.8 = 80L si 80L suffisent)
        const fuelVERatio = config.fuelEnergyRatio !== undefined ? config.fuelEnergyRatio : 1.0;

        // Durée — VE et fuel sont indépendants: le ratio n'affecte que la VE.
        const stintFuelCons = activeFuelCons;
        const stintVECons = (useVE && activeVECons > 0) ? activeVECons : 0;
        const stintMaxLapsByVE = stintVECons > 0 ? Math.floor(100 / stintVECons) : 999;
        const stintMaxLapsByFuel = Math.floor(tankCapacity / stintFuelCons);
        const stintMaxLaps = useVE ? Math.min(stintMaxLapsByVE, stintMaxLapsByFuel) : stintMaxLapsByFuel;

        let lapsDuration = stintMaxLaps;
        if (config.laps && config.laps > 0) lapsDuration = Math.min(config.laps, stintMaxLaps);
        if (simulationLap + lapsDuration > totalLapsTarget) lapsDuration = totalLapsTarget - simulationLap;
        lapsDuration = Math.max(1, lapsDuration);

        // Calculs — fuel et VE sont toujours indépendants (comme dans LMU)
        const fuelNeeded = lapsDuration * stintFuelCons;
        let veDisplay = "-";
        let fuelDisplay = "";

        if (useVE && stintVECons > 0) {
            const veNeeded = lapsDuration * stintVECons;
            veDisplay = `${veNeeded.toFixed(0)}%`;
        }

        const fuelFromVE = useVE && stintVECons > 0 ? (100 * fuelVERatio) : fuelNeeded;

        fuelDisplay = simIdx === currentStintIndex
            ? `${fuelCurrent.toFixed(1)}L (Rest)`
            : `${(useVE && stintVECons > 0 ? fuelFromVE : fuelNeeded).toFixed(1)}L`;

        stints.push({
            id: simIdx, stopNum: simIdx + 1,
            startLap: simulationLap, endLap: simulationLap + lapsDuration,
            lapsCount: lapsDuration, fuel: fuelDisplay,
            virtualEnergy: veDisplay, fuelEnergyRatio: fuelVERatio,
            driver: d, driverId: d.id, tyres: config.tyres || 'AUTO',
            driverSource: resolved.driverId ? resolved.source : 'auto',
            isCurrent: simIdx === currentStintIndex,
            isNext: simIdx === currentStintIndex + 1,
            isDone: false, note: String(stintNotes[simIdx + 1] || "")
        });

        simulationLap += lapsDuration;
        simIdx++;
        if (simIdx > currentStintIndex + (isRaceSession ? MAX_STINTS_LOOKAHEAD : 2)) break;
    }

    // --- PRÉDICTION TRAFIC ---
    const pitPrediction = calculatePitPrediction(allVehicles, strategyEstPitTime, trackLength, avgLapTimeSeconds);

    const fuelSaving = isRaceSession
        ? calculateFuelSaving({
            lapsLeft: totalLapsTarget - currentLap,
            fuelCurrent, tankCapacity, fuelCons: activeFuelCons,
            useVE, veCurrent, veCons: activeVECons,
            pitLoss: pitLossSeconds(strategyEstPitTime)
        })
        : undefined;

    return {
        stints,
        totalLaps: totalLapsTarget,
        lapsPerTank: maxLapsFuel,
        activeFuelCons,
        activeVECons,
        activeLapTime: avgLapTimeSeconds,
        pitStopsRemaining: Math.max(0, stints.length - 1 - currentStintIndex),
        targetFuelCons: manualFuelTarget ?? activeFuelCons,
        targetVECons: useVE ? (manualVETarget ?? activeVECons) : 0,
        pitPrediction,
        fuelSaving
    };
}

// Time lost by one stop: pit lane plus the stop LMU estimates (default when it has none).
export const pitLossSeconds = (strategyEstPitTime: number) =>
    PIT_LANE_LOSS + (strategyEstPitTime > 0 ? strategyEstPitTime : DEFAULT_STATIONARY_TIME);

// Stops still needed for one resource (fuel in L, or virtual energy in %), refilling to full each time.
export const stopsFor = (lapsLeft: number, current: number, capacity: number, consPerLap: number) =>
    Math.max(0, Math.ceil((lapsLeft * consPerLap - current) / capacity));

// Consumption per lap that finishes the race with one stop fewer. Fuel and virtual energy are checked
// apart (each refills to full at a stop); the one needing more stops decides.
export function calculateFuelSaving(p: {
    lapsLeft: number;
    fuelCurrent: number; tankCapacity: number; fuelCons: number;
    useVE: boolean; veCurrent: number; veCons: number;
    pitLoss: number;
}) {
    if (p.lapsLeft <= 0 || p.fuelCurrent <= 0 || p.fuelCons <= 0) return undefined;
    const useVE = p.useVE && p.veCons > 0 && p.veCurrent > 0;

    const fuelStops = stopsFor(p.lapsLeft, p.fuelCurrent, p.tankCapacity, p.fuelCons);
    const veStops = useVE ? stopsFor(p.lapsLeft, p.veCurrent, 100, p.veCons) : 0;
    const stops = Math.max(fuelStops, veStops);
    if (stops === 0) return undefined; // already goes to the flag

    // Only a resource that needs all `stops` has to be saved; the other already fits in one stop fewer.
    const targetFor = (current: number, capacity: number) => (current + (stops - 1) * capacity) / p.lapsLeft;
    const fuelTarget = fuelStops === stops ? targetFor(p.fuelCurrent, p.tankCapacity) : null;
    const veTarget = useVE && veStops === stops ? targetFor(p.veCurrent, 100) : null;
    const savePct = Math.max(
        fuelTarget !== null ? (1 - fuelTarget / p.fuelCons) * 100 : 0,
        veTarget !== null ? (1 - veTarget / p.veCons) * 100 : 0
    );

    return {
        stopsRemaining: stops,
        lapsLeft: p.lapsLeft,
        fuelCons: p.fuelCons,
        fuelTarget,
        veCons: p.veCons,
        veTarget,
        savePct,
        timeGain: p.pitLoss
    };
}

function calculatePitPrediction(
    allVehicles: RawVehicle[],
    strategyEstPitTime: number,
    trackLength: number,
    myLapTime: number
) {
    const totalPitLoss = pitLossSeconds(strategyEstPitTime);

    const me = allVehicles.find(v => Number(v.is_player) === 1);
    if (!me) return undefined;

    // Seconds a car is ahead of me in the race (negative = behind). Race distance (laps + lap_dist) is exact,
    // lapped cars included; the gap to the leader is only a fallback for bridges that don't send lap_dist.
    const useDistance = trackLength > 0 && myLapTime > 0 && me.lap_dist !== undefined;
    const secondsAhead = (v: RawVehicle) => useDistance
        ? ((Number(v.laps || 0) - Number(me.laps || 0)) * trackLength + Number(v.lap_dist || 0) - Number(me.lap_dist || 0))
            / trackLength * myLapTime
        : Number(me.gap_leader || 0) - Number(v.gap_leader || 0);

    // While I stop, every other car gains the whole pit loss on me.
    const rivals = allVehicles
        .filter(v => v !== me)
        .map(v => ({ v, gap: secondsAhead(v) + totalPitLoss, sameClass: v.class === me.class }));
    const ahead = rivals.filter(r => r.gap > 0);
    const behind = rivals.filter(r => r.gap <= 0);
    // Nearest class rivals: the cars that matter for the result.
    const nearest = (list: typeof rivals) => list
        .filter(r => r.sameClass)
        .reduce<typeof rivals[number] | null>((best, r) => (!best || Math.abs(r.gap) < Math.abs(best.gap) ? r : best), null);
    const carName = (v: RawVehicle) => v.driver || v.name || `Car #${v.id}`;
    const classAhead = nearest(ahead);
    const classBehind = nearest(behind);

    // Traffic counts every class: a slower car still blocks the out-lap.
    const trafficCount = rivals.filter(r => Math.abs(r.gap) < 5).length;
    const trafficLevel: 'CLEAR' | 'BUSY' | 'TRAFFIC' = trafficCount >= 3 ? 'TRAFFIC' : trafficCount >= 1 ? 'BUSY' : 'CLEAR';

    return {
        predictedPosition: ahead.length + 1,
        predictedClassPosition: ahead.filter(r => r.sameClass).length + 1,
        carAhead: classAhead ? carName(classAhead.v) : null,
        carBehind: classBehind ? carName(classBehind.v) : null,
        gapToAhead: classAhead ? classAhead.gap : 0,
        gapToBehind: classBehind ? -classBehind.gap : 0,
        trafficLevel
    };
}
