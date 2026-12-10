import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import type { GameState, StrategyData, MapPoint, ChatMessage } from '../types';
import { calculateStrategy, pitLossSeconds } from '../engine/strategyEngine';
import { calculateCautionPit } from '../engine/cautionPit';
import { calculateRainCall } from '../engine/rainCall';
import { INITIAL_GAME_STATE, processGameUpdate } from '../engine/gameUpdate';
import { DEMO_SPEED, DEMO_TEAM_ID, demoPayload, demoSetup } from '../demo/demoRace';
import { normalizeSessionMode } from '../utils/helpers';
import { useSetups } from './useSetups';

import { API_BASE_URL } from '../constants';

const CACHE_MAX_AGE_MS = 2 * 3600 * 1000;

// Strategy fields saved by the offline fallback, applied if the cache is less than 2 hours old.
export const restoreCachedState = (base: GameState, cacheKey: string): GameState => {
    try {
        const cached = localStorage.getItem(cacheKey);
        if (!cached) return base;
        const data = JSON.parse(cached);
        if (!data._ts || Date.now() - data._ts >= CACHE_MAX_AGE_MS) return base;
        return {
            ...base,
            ...(data.currentStint !== undefined && { currentStint: data.currentStint }),
            ...(data.activeDriverId !== undefined && { activeDriverId: data.activeDriverId }),
            ...(data.drivers && { drivers: data.drivers }),
            ...(data.stintConfig && { stintConfig: data.stintConfig }),
            ...(data.stintAssignments && { stintAssignments: data.stintAssignments }),
            ...(data.stintNotes && { stintNotes: data.stintNotes }),
            ...(data.fuelCons && { fuelCons: data.fuelCons }),
            ...(data.veCons && { veCons: data.veCons }),
            ...(data.tankCapacity && { tankCapacity: data.tankCapacity }),
        };
    } catch (error) {
        console.warn('Ignoring invalid race state cache', error);
        return base;
    }
};

export const useRaceData = (teamId: string) => {
    const SESSION_ID = teamId;
    const CHAT_ID = "global-radio";
    const cacheKey = `race_state_${SESSION_ID}`;
    // Dev server only: a simulated race instead of the server (see demo/demoRace.ts).
    const isDemo = import.meta.env.DEV && teamId === DEMO_TEAM_ID;

    const [manualFuelTarget, setManualFuelTarget] = useState<number | null>(null);
    const [manualVETarget, setManualVETarget] = useState<number | null>(null);
    const setupsApi = useSetups();

    // --- ÉTAT INITIAL ---
    // Starts from the offline cache when there is a recent one (the dashboard remounts per team).
    const [gameState, setGameState] = useState<GameState>(() => isDemo
        ? processGameUpdate(INITIAL_GAME_STATE, demoSetup())
        : restoreCachedState(INITIAL_GAME_STATE, cacheKey));

    const [status, setStatus] = useState(isDemo ? "DEMO" : "CONNECTING...");
    const [localRaceTime, setLocalRaceTime] = useState(0);
    const [localStintTime, setLocalStintTime] = useState(0);
    const socketRef = useRef<Socket | null>(null);
    const currentTrackLoadedRef = useRef<string>("");
    const isRaceRunningRef = useRef(false);
    const activeDriverIdRef = useRef<number | string>(1);
    const pitCooldownRef = useRef(false);

    const tId = teamId.toLowerCase();
    const isHypercar = tId.includes('hyper');
    const isLMGT3 = tId.includes('gt3');
    const isLMP3 = tId.includes('lmp3');
    const isLMP2ELMS = tId.includes('elms');
    const sessionMode = normalizeSessionMode(gameState.sessionType);

    // --- SOCKET.IO ---
    useEffect(() => {
        if (isDemo) {
            const start = Date.now();
            const timer = setInterval(() => {
                const data = demoPayload(((Date.now() - start) / 1000) * DEMO_SPEED);
                setGameState(prev => processGameUpdate(prev, data));
                setLocalRaceTime(data.sessionTimeRemainingSeconds);
            }, 500);
            return () => clearInterval(timer);
        }

        const token = localStorage.getItem('token');
        const socket = io(API_BASE_URL, {
            transports: ['websocket'],
            reconnectionAttempts: 10,
            auth: { token }
        });
        socketRef.current = socket;

        socket.on('connect', () => {
            setStatus("AUTHENTICATING...");
            socket.emit('join_session', SESSION_ID);
        });

        socket.on('role_assigned', ({ teamRole, globalRole }) => {
            console.log(`👮 Rôles reçus - Team: ${teamRole}, Global: ${globalRole}`);
            setGameState(prev => ({
                ...prev,
                userTeamRole: teamRole,
                userGlobalRole: globalRole
            }));

            let statusText = "LIVE (MEMBER)";
            if (globalRole === 'ADMIN') statusText = "LIVE (APP ADMIN)";
            else if (teamRole === 'LEADER') statusText = "LIVE (TEAM LEADER)";

            setStatus(statusText);
        });

        socket.on('access_denied', (msg) => {
            alert("⛔ " + msg);
            window.location.href = "/";
        });

        socket.on('disconnect', () => setStatus("RECONNECTING..."));

        socket.on('race_update', (data) => {
            setGameState(prev => {
                const newState = processGameUpdate(prev, data);
                return { ...newState, userGlobalRole: prev.userGlobalRole, userTeamRole: prev.userTeamRole };
            });
            if (data.sessionTimeRemainingSeconds !== undefined) setLocalRaceTime(data.sessionTimeRemainingSeconds);
        });

        socket.on('strategy_update', (changes) => {
            setGameState(prev => {
                const newState = processGameUpdate(prev, changes);
                return { ...newState, userGlobalRole: prev.userGlobalRole, userTeamRole: prev.userTeamRole };
            });
        });

        socket.on('chat_message', (msg) => setGameState(prev => {
            if (prev.chatMessages.some(m => m.id === msg.id)) return prev;
            const msgs = [...prev.chatMessages, msg];
            return { ...prev, chatMessages: msgs.length > 500 ? msgs.slice(-500) : msgs };
        }));

        return () => {
            socket.removeAllListeners();
            socket.disconnect();
        };
    }, [SESSION_ID, isDemo]);

    // --- OFFLINE FALLBACK: persist critical state to localStorage ---
    useEffect(() => {
        if (gameState.trackName === "WAITING..." || !gameState.isRaceRunning) return;
        const toCache = {
            currentStint: gameState.currentStint, activeDriverId: gameState.activeDriverId,
            drivers: gameState.drivers, stintConfig: gameState.stintConfig,
            stintAssignments: gameState.stintAssignments, stintNotes: gameState.stintNotes,
            fuelCons: gameState.fuelCons, veCons: gameState.veCons, tankCapacity: gameState.tankCapacity,
            raceDurationHours: gameState.raceDurationHours, trackName: gameState.trackName,
            _ts: Date.now()
        };
        try {
            localStorage.setItem(cacheKey, JSON.stringify(toCache));
        } catch {
            // Ignore storage quota/private mode errors.
        }
    }, [
        gameState.currentStint,
        gameState.activeDriverId,
        gameState.drivers,
        gameState.stintConfig,
        gameState.stintAssignments,
        gameState.stintNotes,
        gameState.fuelCons,
        gameState.veCons,
        gameState.tankCapacity,
        gameState.raceDurationHours,
        gameState.trackName,
        gameState.isRaceRunning,
        cacheKey
    ]);

    // --- SYNC ---
    const syncUpdate = useCallback((changes: Partial<GameState>) => {
        setGameState(prev => ({ ...prev, ...changes }));
        if (socketRef.current && socketRef.current.connected) {
            socketRef.current.emit('update_strategy', { teamId: SESSION_ID, changes });
        }
    }, [SESSION_ID]);

    // --- MAP AUTO-LOAD ---
    useEffect(() => {
        const trackName = gameState.trackName;
        const trackLen = Math.round(gameState.trackLength || 0);
        const uniqueMapId = (trackName && trackLen > 0) ? `${trackName}_${trackLen}` : trackName;

        if (uniqueMapId && uniqueMapId !== "WAITING..." && uniqueMapId !== "Unknown" && currentTrackLoadedRef.current !== uniqueMapId) {
            fetch(`${API_BASE_URL}/api/tracks/${encodeURIComponent(uniqueMapId)}`)
                .then(res => res.ok ? res.json() : [])
                .then(points => { if (points.length > 0) syncUpdate({ trackMap: points }); })
                .catch(() => {
                    // Ignore track auto-load failures; live data still works.
                });
            currentTrackLoadedRef.current = uniqueMapId;
        }
    }, [gameState.trackName, gameState.trackLength, syncUpdate]);

    // --- PERMISSIONS ---
    const canEditStrategy = true;
    const canManageLineup =
        gameState.userGlobalRole === 'ADMIN'
        || gameState.userTeamRole === 'LEADER'
        || gameState.userTeamRole === 'MEMBER';
    const canAccessAdmin = gameState.userGlobalRole === 'ADMIN' || gameState.userTeamRole === 'LEADER';

    const saveTrackMap = useCallback((points: MapPoint[]) => {
        syncUpdate({ trackMap: points });
        const uniqueMapId = `${gameState.trackName}_${Math.round(gameState.trackLength || 0)}`;
        fetch(`${API_BASE_URL}/api/tracks`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ trackName: uniqueMapId, points })
        }).catch(console.error);
    }, [gameState.trackName, gameState.trackLength, syncUpdate]);

    // --- TIMERS ---
    useEffect(() => { isRaceRunningRef.current = gameState.isRaceRunning; }, [gameState.isRaceRunning]);
    useEffect(() => { activeDriverIdRef.current = gameState.activeDriverId; }, [gameState.activeDriverId]);

    useEffect(() => {
        const interval = setInterval(() => {
            if (!isRaceRunningRef.current) return;
            setLocalStintTime(prev => prev + 1);
            setGameState(prev => ({
                ...prev,
                drivers: prev.drivers.map(d =>
                    d.id === activeDriverIdRef.current
                        ? { ...d, totalDriveTime: (d.totalDriveTime || 0) + 1 }
                        : d
                )
            }));
        }, 1000);
        return () => clearInterval(interval);
    }, []);

    // --- CALCULATEUR STRATÉGIQUE (V3) ---
    const strategyData: StrategyData = useMemo(() => {
        const veStats = gameState.telemetry.VE || { VEcurrent: 0, VElastLapCons: 0, VEaverageCons: 0 };
        const fuelStats = gameState.telemetry.fuel || { current: 0, max: 0, lastLapCons: 0, averageCons: 0 };

        return calculateStrategy({
            currentLap: gameState.telemetry.laps,
            carCategory: gameState.telemetry.carCategory || "",
            fuelCurrent: fuelStats.current,
            fuelMax: fuelStats.max,
            fuelAvgCons: fuelStats.averageCons,
            veAvgCons: veStats.VEaverageCons,
            veLastLapCons: veStats.VElastLapCons,
            strategyEstPitTime: gameState.telemetry.strategyEstPitTime,
            currentStint: gameState.currentStint,
            sessionMode,
            raceTimeRemaining: localRaceTime,
            // Before a valid average exists, use LMU's own estimated lap time for our car.
            avgLapTimeSeconds: gameState.avgLapTimeSeconds
                || gameState.allVehicles.find(v => Number(v.is_player) === 1)?.est_lap_time
                || 0,
            leaderLaps: gameState.telemetry.leaderLaps || 0,
            leaderAvgLapTime: gameState.telemetry.leaderAvgLapTime || 0,
            activeDriverId: gameState.activeDriverId,
            drivers: gameState.drivers,
            stintConfig: gameState.stintConfig,
            stintAssignments: gameState.stintAssignments || {},
            stintNotes: gameState.stintNotes,
            fuelCons: gameState.fuelCons,
            veCons: gameState.veCons,
            tankCapacity: gameState.tankCapacity,
            manualFuelTarget,
            manualVETarget,
            isHypercar,
            isLMGT3,
            allVehicles: gameState.allVehicles,
            trackLength: gameState.trackLength,
            veCurrent: veStats.VEcurrent
        });
    }, [
        gameState.telemetry.laps, gameState.telemetry.fuel, gameState.telemetry.VE,
        gameState.telemetry.strategyEstPitTime,
        gameState.telemetry.carCategory, gameState.telemetry.leaderLaps, gameState.telemetry.leaderAvgLapTime,
        gameState.currentStint, gameState.stintConfig, gameState.stintAssignments, gameState.stintNotes,
        gameState.drivers, gameState.activeDriverId, gameState.avgLapTimeSeconds,
        gameState.fuelCons, gameState.veCons, gameState.tankCapacity, gameState.allVehicles, gameState.trackLength,
        localRaceTime, isHypercar, isLMGT3, manualFuelTarget, manualVETarget, sessionMode
    ]);

    // Race calls built on the strategy numbers (laps left, consumption, pace).
    const { telemetry } = gameState;
    const cautionPit = useMemo(() => sessionMode !== 'RACE' ? undefined : calculateCautionPit({
        yellowFlagState: gameState.yellowFlagState,
        onLeadLap: Number(gameState.allVehicles.find(v => Number(v.is_player) === 1)?.laps_behind_leader ?? 0) === 0,
        pitLoss: pitLossSeconds(telemetry.strategyEstPitTime),
        lapsLeft: strategyData.totalLaps - telemetry.laps,
        fuelCurrent: telemetry.fuel.current,
        tankCapacity: telemetry.fuel.max || gameState.tankCapacity,
        fuelCons: strategyData.activeFuelCons,
        useVE: strategyData.activeVECons > 0,
        veCurrent: telemetry.VE.VEcurrent,
        veCons: strategyData.activeVECons
    }), [sessionMode, gameState.yellowFlagState, gameState.allVehicles, gameState.tankCapacity, telemetry, strategyData]);

    const rainCall = useMemo(() => {
        const sessionDuration = gameState.raceDurationHours * 3600;
        return calculateRainCall({
            compound: String(telemetry.tireCompounds?.fl ?? ''),
            trackWetness: gameState.trackWetness,
            rainIntensity: gameState.rainIntensity,
            forecast: gameState.weatherForecast,
            elapsed: Math.max(0, sessionDuration - localRaceTime),
            sessionDuration,
            lapTime: strategyData.activeLapTime
        });
    }, [telemetry.tireCompounds, gameState.trackWetness, gameState.rainIntensity, gameState.weatherForecast,
        gameState.raceDurationHours, localRaceTime, strategyData.activeLapTime]);

    const confirmPitStop = () => {
        if (pitCooldownRef.current) return;
        pitCooldownRef.current = true;
        setTimeout(() => { pitCooldownRef.current = false; }, 2000);

        const resolvePlannedDriverId = (stintIdx: number): number | string | undefined => {
            const configured = gameState.stintConfig?.[stintIdx]?.driverId;
            if (configured !== undefined && configured !== null && configured !== '') return configured;

            const legacy = gameState.stintAssignments?.[stintIdx as unknown as keyof typeof gameState.stintAssignments];
            if (legacy !== undefined && legacy !== null && legacy !== '') return legacy;

            if (!gameState.drivers.length) return undefined;
            const currentIdx = gameState.drivers.findIndex(d => d.id === gameState.activeDriverId);
            if (currentIdx < 0) return gameState.drivers[0]?.id;
            return gameState.drivers[(currentIdx + 1) % gameState.drivers.length]?.id;
        };

        const nextStint = (gameState.currentStint || 0) + 1;
        const nextDriverId = resolvePlannedDriverId(nextStint);
        syncUpdate({ currentStint: nextStint, activeDriverId: nextDriverId, stintDuration: 0 });
        setLocalStintTime(0);
    };

    const undoPitStop = () => {
        if(gameState.currentStint > 0) {
            const prevStint = gameState.currentStint - 1;
            const prevDriverId = gameState.stintConfig?.[prevStint]?.driverId
                || gameState.stintAssignments?.[prevStint as unknown as keyof typeof gameState.stintAssignments]
                || gameState.drivers[0]?.id;
            syncUpdate({ currentStint: prevStint, activeDriverId: prevDriverId });
        }
    };

    const resetRace = () => {
        if(confirm("⚠️ RESET COMPLET ?")) {
            syncUpdate({
                isRaceRunning: false, raceTime: gameState.raceDurationHours*3600,
                stintDuration: 0, currentStint: 0, incidents: [], lapHistory: [],
                drivers: gameState.drivers.map(d => ({...d, totalDriveTime: 0})),
                stintConfig: {}, stintNotes: {}
            });
            setLocalRaceTime(gameState.raceDurationHours*3600);
            setLocalStintTime(0);
        }
    };

    const updateStintConfig = (idx: number, k: string, v: any) => {
        const newConfig = { ...gameState.stintConfig };
        if (!newConfig[idx]) newConfig[idx] = {};
        newConfig[idx] = { ...newConfig[idx], [k]: v };

        syncUpdate({ stintConfig: newConfig });
    };

    const updateStintConfigBulk = (idx: number, patch: Record<string, unknown>) => {
        const newConfig = { ...gameState.stintConfig };
        if (!newConfig[idx]) newConfig[idx] = {};
        newConfig[idx] = { ...newConfig[idx], ...patch };
        syncUpdate({ stintConfig: newConfig });
    };

    return {
        gameState, syncUpdate, status, localRaceTime, localStintTime, strategyData, cautionPit, rainCall,
        confirmPitStop, undoPitStop, resetRace, CHAT_ID, isHypercar, isLMGT3, isLMP3, isLMP2ELMS,
        sessionMode,
        setManualFuelTarget, setManualVETarget, updateStintConfig, updateStintConfigBulk, saveTrackMap,
        ...setupsApi,
        sendMessage: (msg: ChatMessage) => {
            setGameState(prev => {
                const msgs = [...prev.chatMessages, msg];
                return { ...prev, chatMessages: msgs.length > 500 ? msgs.slice(-500) : msgs };
            });
            socketRef.current?.emit('send_chat_message', { teamId: SESSION_ID, message: msg });
        },
        canEditStrategy,
        canManageLineup,
        canAccessAdmin,
        userRole: gameState.userTeamRole
    };
};

