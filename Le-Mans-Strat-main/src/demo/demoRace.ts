import type { MapPoint, RawDoc, RawVehicle, WeatherNode } from '../types';

// Dev-only fake race. Builds the same payload the bridge sends, as a pure function of simulated time,
// so every view can be worked on without the game or the server.
// "hyper" in the id makes the dashboard treat the team as a Hypercar (virtual energy shown).
export const DEMO_TEAM_ID = 'demo-hypercar';
export const DEMO_SPEED = 5; // simulated seconds per real second

const TRACK_NAME = 'Demo Circuit';
const TRACK_LENGTH = 5400; // m
const RACE_SECONDS = 6 * 3600;
const TANK = 90; // L
const FUEL_PER_LAP = 3.1; // L
const VE_PER_LAP = 7.8; // % : energy runs out before fuel, as on a real Hypercar
const STINT_LAPS = 12;
const PIT_TIME = 62; // s
const PLAYER = 1;
const RAIN_START = 5000; // s of race time: inside forecast node 1, so "rain soon" shows from the start
const RAIN_END = 8000;
const FORECAST_NODES = 5;
const TYRE_DEG = 0.08; // s lost per lap of tyre age

const DRIVERS = [
    { id: 1, name: 'A. Martin', color: '#3b82f6' },
    { id: 2, name: 'L. Dubois', color: '#ec4899' },
    { id: 3, name: 'S. Moreau', color: '#22c55e' },
];

// [driver, class, mean lap time in s]
const CARS: [string, string, number][] = [
    ['Rival Hyper #5', 'Hypercar', 100.2],
    ['Demo Team #7', 'Hypercar', 100.6],
    ['Rival Hyper #12', 'Hypercar', 101.1],
    ['Rival Hyper #50', 'Hypercar', 101.5],
    ['Proto #22', 'LMP2', 106.0],
    ['Proto #28', 'LMP2', 106.4],
    ['Proto #34', 'LMP2', 106.9],
    ['Proto #41', 'LMP2', 107.3],
    ['GT #46', 'LMGT3', 113.0],
    ['GT #54', 'LMGT3', 113.4],
    ['GT #77', 'LMGT3', 113.9],
    ['GT #92', 'LMGT3', 114.5],
];

// Closed track outline; frac in [0, 1) is the share of a lap done.
const trackPoint = (frac: number): MapPoint => {
    const a = frac * 2 * Math.PI;
    return {
        x: Math.round(800 * Math.cos(a) + 200 * Math.sin(2 * a)),
        z: Math.round(450 * Math.sin(a)),
        sector: frac < 1 / 3 ? 1 : frac < 2 / 3 ? 2 : 3,
    };
};

// Deterministic lap-to-lap variation, so a given time always gives the same payload.
const noise = (seed: number) => Math.sin(seed * 12.9898) * 0.3;

const rainAt = (t: number) => {
    if (t < RAIN_START || t > RAIN_END) return 0;
    return Math.sin(((t - RAIN_START) / (RAIN_END - RAIN_START)) * Math.PI) * 0.7;
};

const lapTimeOf = (carIdx: number, lap: number, t: number) =>
    CARS[carIdx][2] * (1 + rainAt(t) * 0.12) + noise(carIdx * 1000 + lap) + TYRE_DEG * ((lap - 1) % STINT_LAPS);

// Full-course yellow every 25 min, through LMU's phases: pending, pits closed, pits open, resume.
const yellowPhaseAt = (t: number) => {
    const c = t % 1500;
    return c < 30 ? 1 : c < 90 ? 2 : c < 210 ? 4 : c < 240 ? 6 : 0;
};

// Sent once when the demo starts: lineup and race settings, which the user may then edit.
export const demoSetup = (): RawDoc => ({
    drivers: DRIVERS,
    activeDriverId: PLAYER,
    raceDurationHours: RACE_SECONDS / 3600,
    tankCapacity: TANK,
    fuelCons: FUEL_PER_LAP,
    veCons: VE_PER_LAP,
    trackMap: Array.from({ length: 200 }, (_, i) => trackPoint(i / 200)),
    driverMinSeconds: 3600,
    driverMaxSeconds: 9000,
});

export const demoPayload = (t: number): RawDoc & { sessionTimeRemainingSeconds: number } => {
    // Distance covered, mean pace only; cars start a few metres apart on the grid.
    const dist = CARS.map(([, , lap], i) => (t * TRACK_LENGTH) / lap - i * 15);
    const order = dist.map((d, i) => ({ d, i })).sort((a, b) => b.d - a.d);
    const leaderDist = order[0].d;

    const vehicles: RawVehicle[] = order.map(({ d, i }, rank) => {
        const [driver, cls, meanLap] = CARS[i];
        const laps = Math.max(0, Math.floor(d / TRACK_LENGTH));
        const frac = Math.max(0, d / TRACK_LENGTH - laps);
        const last = laps > 0 ? lapTimeOf(i, laps, t) : 0;
        const ahead = rank > 0 ? order[rank - 1].d : d;
        const pace = TRACK_LENGTH / meanLap; // m/s
        const curS1 = lapTimeOf(i, laps + 1, t) * 0.32;
        const { x, z } = trackPoint(frac);
        return {
            id: i,
            driver,
            vehicle: driver,
            class: cls,
            position: rank + 1,
            classPosition: order.slice(0, rank + 1).filter(o => CARS[o.i][1] === cls).length,
            is_player: i === PLAYER ? 1 : 0,
            laps,
            last_lap: last,
            best_lap: laps > 0 ? meanLap - 0.6 : 0,
            est_lap_time: meanLap,
            gap_leader: (leaderDist - d) / pace,
            gap_next: (ahead - d) / pace,
            laps_behind_leader: Math.floor((leaderDist - d) / TRACK_LENGTH),
            laps_behind_next: Math.floor((ahead - d) / TRACK_LENGTH),
            sectors_last: laps > 0 ? [last * 0.32, last * 0.66] : [],
            sectors_cur: frac > 2 / 3 ? [curS1, curS1 + lapTimeOf(i, laps + 1, t) * 0.34] : frac > 1 / 3 ? [curS1] : [],
            sectors_best: laps > 0 ? [(meanLap - 0.6) * 0.32, (meanLap - 0.6) * 0.66] : [],
            in_pits: laps % STINT_LAPS === STINT_LAPS - 1 && frac > 0.95,
            lap_dist: frac * TRACK_LENGTH,
            in_garage_stall: 0,
            pit_stops: Math.floor(laps / STINT_LAPS),
            penalties: 0,
            status: 0,
            x,
            z,
            sector: frac < 1 / 3 ? 1 : frac < 2 / 3 ? 2 : 0,
        };
    });

    const me = vehicles.find(v => v.is_player === 1)!;
    const myLaps = me.laps ?? 0;
    const lapsInStint = (Math.max(0, dist[PLAYER]) / TRACK_LENGTH) % STINT_LAPS;
    const fuel = TANK - FUEL_PER_LAP * lapsInStint;
    const ve = 100 - VE_PER_LAP * lapsInStint;
    const wear = 1 - 0.006 * lapsInStint;
    const frac = Math.max(0, dist[PLAYER] / TRACK_LENGTH - myLaps);
    const speed = 190 + 110 * Math.cos(frac * 2 * Math.PI * 5);
    const braking = Math.cos(frac * 2 * Math.PI * 5) < -0.6;
    const rain = rainAt(t);
    // Tyres only change at a stop: the car stays on the compound chosen when its stint started.
    const stintStartT = Math.floor(myLaps / STINT_LAPS) * STINT_LAPS * CARS[PLAYER][2];
    const compound = rainAt(stintStartT) > 0.2 ? 'WET' : 'MEDIUM';

    // LMU forecast nodes, evenly spread over the race (the bridge sends no node times).
    const nodeLen = RACE_SECONDS / FORECAST_NODES;
    const forecast: WeatherNode[] = Array.from({ length: FORECAST_NODES }, (_, k) => {
        const rainy = k * nodeLen < RAIN_END && (k + 1) * nodeLen > RAIN_START;
        return { rain: rainy ? 0.8 : 0.05, cloud: rainy ? 0.9 : 0.3, temp: rainy ? 18 : 22 };
    });

    return {
        sessionTimeRemainingSeconds: Math.max(0, RACE_SECONDS - t),
        scoring: {
            time: { current: t, end: RACE_SECONDS, session: 'RACE' },
            flags: { yellow_global: yellowPhaseAt(t) },
            track: TRACK_NAME,
            length: TRACK_LENGTH,
            vehicles,
            vehicle_data: {
                laps: myLaps,
                class: 'Hypercar',
                in_pits: me.in_pits,
                last_lap: me.last_lap,
                best_lap: me.best_lap,
                position: me.position,
                classPosition: me.classPosition,
                in_garage_stall: 0,
                est_lap_time: me.est_lap_time,
            },
            weather: { wind_speed: 3.2, wetness_path: [0, Math.min(1, rain * 1.2), 0], track_temp: 34 - rain * 10 },
        },
        telemetry: {
            maxRpm: 9000,
            laps: myLaps,
            times: { current: frac * CARS[PLAYER][2] },
            speed,
            rpm: 5000 + speed * 12,
            gear: Math.min(7, Math.max(1, Math.round(speed / 45))),
            inputs: { thr: braking ? 0 : 1, brk: braking ? 0.8 : 0, clt: 0, str: Math.sin(frac * 2 * Math.PI * 5) * 0.3 },
            temps: { water: 86 + rain * -4, oil: 102 },
            fuel,
            fuelCapacity: TANK,
            virtual_energy: ve,
            max_virtual_energy: 100,
            electric: { charge: 0.6, torque: 120, rpm: 9000, temp_motor: 70, temp_water: 55, state: 1 },
            tires: {
                wear: [wear, wear, wear + 0.01, wear + 0.01],
                press: [172, 172, 168, 168],
                temp: { fl: [88, 92, 90], fr: [87, 91, 89], rl: [84, 88, 86], rr: [83, 87, 85] },
                brake_temp: [braking ? 650 : 420, braking ? 640 : 410, 380, 370],
                brake_wear: [0.92, 0.92, 0.95, 0.95],
                compounds: { fl: compound, fr: compound, rl: compound, rr: compound },
            },
            leaderLaps: vehicles[0].laps,
            leaderAvgLapTime: vehicles[0].est_lap_time,
        },
        pit: { strategy: { time_min: PIT_TIME, fuel_to_add: TANK - fuel, laps_to_add: STINT_LAPS } },
        weather_det: { rain_intensity: rain, cloudiness: Math.min(1, 0.3 + rain), ambient_temp: 22 - rain * 4 },
        rules: { sc: { active: t > 1800 && t < 2100 ? 1 : 0 }, my_status: { pits_open: true } },
        lastLapFuelConsumption: FUEL_PER_LAP + noise(myLaps) * 0.1,
        averageConsumptionFuel: FUEL_PER_LAP,
        lastLapVEConsumption: VE_PER_LAP + noise(myLaps + 7) * 0.3,
        averageConsumptionVE: VE_PER_LAP,
        weatherForecast: forecast,
    };
};
