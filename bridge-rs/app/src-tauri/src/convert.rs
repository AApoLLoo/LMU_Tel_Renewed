//! Game data (lmu-reader) → protocol messages. Stateless.

use lmu_reader::Snapshot;
use lmu_reader::bindings::{TelemInfoV01, TelemVect3, TelemWheelV01, VehicleScoringInfoV01};
use lmu_reader::rest::{self, RestData};
use protocol::*;
use std::collections::HashMap;

const KELVIN: f64 = 273.15;

pub fn finite(x: f64) -> Option<f64> {
    x.is_finite().then_some(x)
}

fn positive(x: f64) -> Option<f64> {
    finite(x).filter(|v| *v > 0.0)
}

fn celsius(kelvin: f64) -> Option<f64> {
    finite(kelvin).filter(|k| *k > 0.0).map(|k| k - KELVIN)
}

/// Optimal tyre temperature; the header gives no unit, so a value above 200 is taken as Kelvin.
fn optimal_c(t: f64) -> Option<f64> {
    positive(t).map(|t| if t > 200.0 { t - KELVIN } else { t })
}

/// Split times from the game's cumulative sectors: [S1, S2, S3]; unset or negative values are `None`,
/// and a lap without a time (deleted for track limits) has none.
pub fn sectors(s1: f64, s2_cum: f64, lap: f64) -> [Option<f64>; 3] {
    let s1 = positive(s1);
    let s2 = positive(s2_cum);
    let Some(lap) = positive(lap) else { return [None; 3] };
    [s1, s1.zip(s2).and_then(|(a, b)| positive(b - a)), s2.and_then(|a| positive(lap - a))]
}

fn vec3(v: TelemVect3) -> Option<Vec3> {
    let [x, y, z] = v.xyz();
    (x.is_finite() && y.is_finite() && z.is_finite()).then_some(Vec3 { x, y, z })
}

/// NUL-terminated C string from the game, lossy UTF-8.
pub fn cstr(bytes: &[std::os::raw::c_char]) -> String {
    let b: Vec<u8> = bytes.iter().map(|&c| c as u8).take_while(|&c| c != 0).collect();
    String::from_utf8_lossy(&b).trim().to_string()
}

fn non_empty(s: String) -> Option<String> {
    (!s.is_empty()).then_some(s)
}

pub fn session_kind(raw: i32) -> SessionKind {
    match raw {
        1..=4 => SessionKind::Practice,
        5..=8 => SessionKind::Qualify,
        9 => SessionKind::Warmup,
        10.. => SessionKind::Race,
        _ => SessionKind::Test,
    }
}

/// Scoring entry of the car whose telemetry is at `telem_idx` (matched by id; indexes may differ).
pub fn scoring_for(snap: &Snapshot, id: i32) -> Option<VehicleScoringInfoV01> {
    (0..snap.vehicle_count()).filter_map(|i| snap.vehicle_scoring(i)).find(|v| { v.mID } == id)
}

fn wheels<T>(w: &[TelemWheelV01; 4], f: impl Fn(&TelemWheelV01) -> T) -> Wheels<T> {
    [f(&w[0]), f(&w[1]), f(&w[2]), f(&w[3])]
}

fn avg3(v: [f64; 3]) -> f64 {
    (v[0] + v[1] + v[2]) / 3.0
}

/// The tyres on the car, both axles when they differ.
pub fn compound(t: &TelemInfoV01) -> Option<String> {
    let (front, rear) = (non_empty(cstr(&{ t.mFrontTireCompoundName })), non_empty(cstr(&{ t.mRearTireCompoundName })));
    match (front, rear) {
        (Some(f), Some(r)) if f != r => Some(format!("{f} / {r}")),
        (f, r) => f.or(r),
    }
}

pub fn car(snap: &Snapshot, rest: &RestData, idx: usize) -> Option<Car> {
    let t: TelemInfoV01 = snap.telemetry(idx)?;
    let scor = scoring_for(snap, t.mID);
    let w = { t.mWheel };
    let [vx, vy, vz] = { t.mLocalVel }.xyz();
    let front = non_empty(cstr(&{ t.mFrontTireCompoundName }));
    let rear = non_empty(cstr(&{ t.mRearTireCompoundName }));
    let rest_wheels = |v: Option<[f64; 4]>| v.map_or([None; 4], |a| a.map(Some));
    Some(Car {
        lap: u32::try_from(t.mLapNumber).ok(),
        lap_distance_m: scor.and_then(|s| finite(s.mLapDist)),
        gear: Some(t.mGear),
        rpm: finite(t.mEngineRPM),
        max_rpm: finite(t.mEngineMaxRPM),
        speed_kmh: finite((vx * vx + vy * vy + vz * vz).sqrt() * 3.6),
        inputs: Inputs {
            throttle: finite(t.mFilteredThrottle),
            brake: finite(t.mFilteredBrake),
            clutch: finite(t.mFilteredClutch),
            steering: finite(t.mFilteredSteering),
        },
        fuel_l: finite(t.mFuel),
        fuel_capacity_l: positive(t.mFuelCapacity),
        ve_fraction: finite(t.mVirtualEnergy as f64),
        oil_temp_c: finite(t.mEngineOilTemp),
        water_temp_c: finite(t.mEngineWaterTemp),
        turbo_kpa: finite(t.mTurboBoostPressure).map(|pa| pa / 1000.0),
        engine_torque_nm: finite(t.mEngineTorque),
        steering_torque_nm: finite(t.mSteeringShaftTorque),
        local_velocity: vec3(t.mLocalVel),
        local_acceleration: vec3(t.mLocalAccel),
        tyres: Tyres {
            surface_c: wheels(&w, |x| celsius(avg3(x.mTemperature))),
            carcass_c: wheels(&w, |x| celsius(x.mTireCarcassTemperature)),
            inner_layer_c: wheels(&w, |x| celsius(avg3(x.mTireInnerLayerTemperature))),
            pressure_kpa: wheels(&w, |x| finite(x.mPressure)),
            wear: wheels(&w, |x| finite(x.mWear)),
            compound: [front.clone(), front, rear.clone(), rear],
            flat: wheels(&w, |x| x.mFlat),
            detached: wheels(&w, |x| x.mDetached),
            optimal_c: wheels(&w, |x| optimal_c(x.mOptimalTemp as f64)),
        },
        brakes: Brakes {
            temp_c: wheels(&w, |x| celsius(x.mBrakeTemp)),
            wear: rest_wheels(rest.brake_wear),
            rear_bias: finite(t.mRearBrakeBias),
        },
        electronics: Electronics {
            tc: Some(t.mTC as u8),
            tc_max: Some(t.mTCMax as u8),
            tc_slip: Some(t.mTCSlip as u8),
            tc_cut: Some(t.mTCCut as u8),
            abs: Some(t.mABS as u8),
            abs_max: Some(t.mABSMax as u8),
            motor_map: Some(t.mMotorMap as u8),
            brake_migration: Some(t.mMigration as u8),
            anti_sway_front: Some(t.mFrontAntiSway as u8),
            anti_sway_rear: Some(t.mRearAntiSway as u8),
            tc_active: t.mTCActive,
            abs_active: t.mABSActive,
            speed_limiter_active: t.mSpeedLimiterActive,
            headlights: t.mHeadlights,
            wiper_state: Some(t.mWiperState as u8),
        },
        hybrid: Hybrid {
            battery_fraction: finite(t.mBatteryChargeFraction),
            motor_rpm: finite(t.mElectricBoostMotorRPM),
            motor_torque_nm: finite(t.mElectricBoostMotorTorque),
            motor_temp_c: finite(t.mElectricBoostMotorTemperature),
            motor_state: Some(t.mElectricBoostMotorState as u8),
            regen_kw: finite(t.mRegen as f64),
            soc: finite(t.mSoC as f64).map(|s| if s > 1.0 { s / 100.0 } else { s }),
            lift_and_coast: Some(t.mLiftAndCoastProgress),
        },
        damage: Damage {
            dents: { t.mDentSeverity }.map(|d| d as u8),
            overheating: t.mOverheating,
            aero: rest.aero_damage,
            suspension: rest_wheels(rest.suspension_damage),
        },
        delta_best_s: finite(t.mDeltaBest as f64),
        lap_invalidated: t.mLapInvalidated,
        gap_car_ahead_s: finite(t.mTimeGapCarAhead as f64),
        gap_car_behind_s: finite(t.mTimeGapCarBehind as f64),
        track_limits_steps: Some(t.mTrackLimitsSteps),
    })
}

pub fn field(snap: &Snapshot) -> Field {
    let info = snap.scoring_info();
    let mut vehicles: Vec<FieldVehicle> = (0..snap.vehicle_count())
        .filter_map(|i| snap.vehicle_scoring(i))
        .map(|v| {
            let [x, _, z] = { v.mPos }.xyz();
            FieldVehicle {
                id: v.mID,
                is_player: v.mIsPlayer,
                driver: cstr(&{ v.mDriverName }),
                vehicle: cstr(&{ v.mVehicleName }),
                class: cstr(&{ v.mVehicleClass }),
                position: (v.mPlace > 0).then_some(v.mPlace as u32),
                class_position: None,
                laps: u32::try_from(v.mTotalLaps).ok(),
                best_lap_s: positive(v.mBestLapTime),
                last_lap_s: positive(v.mLastLapTime),
                estimated_lap_s: positive(v.mEstimatedLapTime),
                gap_leader_s: finite(v.mTimeBehindLeader),
                gap_next_s: finite(v.mTimeBehindNext),
                laps_behind_leader: Some(v.mLapsBehindLeader),
                laps_behind_next: Some(v.mLapsBehindNext),
                lap_distance_m: finite(v.mLapDist),
                sector: v.mSector as u8,
                in_pits: v.mInPits,
                in_garage: v.mInGarageStall,
                pit_state: v.mPitState,
                pit_stops: v.mNumPitstops.max(0) as u32,
                penalties: v.mNumPenalties.max(0) as u32,
                stint_laps: None,
                finish_status: v.mFinishStatus as i8,
                fuel_fraction: Some(v.mFuelFraction as f64 / 255.0),
                x: finite(x),
                z: finite(z),
                last_sectors_s: sectors(v.mLastSector1, v.mLastSector2, v.mLastLapTime),
                blue_flag: v.mFlag == 6,
                lap_start_s: positive(v.mLapStartET),
            }
        })
        .collect();
    let mut by_class: HashMap<String, Vec<(u32, usize)>> = HashMap::new();
    for (i, v) in vehicles.iter().enumerate() {
        if let Some(p) = v.position {
            by_class.entry(v.class.clone()).or_default().push((p, i));
        }
    }
    for list in by_class.values_mut() {
        list.sort();
        for (rank, &(_, i)) in list.iter().enumerate() {
            vehicles[i].class_position = Some(rank as u32 + 1);
        }
    }
    let [wx, wy, wz] = { info.mWind }.xyz();
    Field {
        session: SessionInfo {
            kind: session_kind(info.mSession),
            track: cstr(&{ info.mTrackName }),
            track_length_m: positive(info.mLapDist),
            elapsed_s: finite(info.mCurrentET),
            end_s: positive(info.mEndET),
            remaining_s: finite(info.mSessionTimeRemaining as f64),
            max_laps: Some(info.mMaxLaps),
            game_phase: info.mGamePhase,
            yellow_flag_state: info.mYellowFlagState as i8,
            sector_flags: { info.mSectorFlag }.map(|f| !matches!(f, 0 | 11) as i8),
            time_of_day_s: finite(info.mTimeOfDay as f64),
            ambient_c: finite(info.mAmbientTemp),
            track_c: finite(info.mTrackTemp),
            raining: finite(info.mRaining),
            cloud_coverage: finite(info.mCloudCoverage as f64),
            wetness_avg: finite(info.mAvgPathWetness),
            wetness_min: finite(info.mMinPathWetness),
            wetness_max: finite(info.mMaxPathWetness),
            wind: (wx.is_finite() && wy.is_finite() && wz.is_finite()).then_some(Vec3 { x: wx, y: wy, z: wz }),
            track_limits_steps_per_point: (info.mTrackLimitsStepsPerPoint > 0).then_some(info.mTrackLimitsStepsPerPoint),
            track_limits_steps_per_penalty: (info.mTrackLimitsStepsPerPenalty > 0).then_some(info.mTrackLimitsStepsPerPenalty),
            grip_level: Some(info.mTrackGripLevel),
        },
        vehicles,
    }
}

fn forecast(f: &rest::Forecast) -> Forecast {
    let nodes = |v: &[rest::ForecastNode]| {
        v.iter()
            .map(|n| ForecastNode {
                start_fraction: n.start_fraction,
                sky: n.sky,
                temp_c: n.temp_c,
                rain_chance: n.rain_chance,
                humidity: n.humidity,
                wind_kmh: n.wind_kmh,
                wind_direction: n.wind_direction,
            })
            .collect()
    };
    Forecast { practice: nodes(&f.practice), qualify: nodes(&f.qualify), race: nodes(&f.race) }
}

fn pit_stop_times(p: &rest::PitStopTimes) -> PitStopTimes {
    PitStopTimes {
        fuel_fill_lps: p.fuel_fill_lps,
        fuel_insert_s: p.fuel_insert_s,
        fuel_remove_s: p.fuel_remove_s,
        fuel_concurrent: p.fuel_concurrent,
        ve_fill_pct_s: p.ve_fill_pct_s,
        ve_insert_s: p.ve_insert_s,
        ve_remove_s: p.ve_remove_s,
        ve_concurrent: p.ve_concurrent,
        four_tyres_s: p.four_tyres_s,
        two_tyres_s: p.two_tyres_s,
        tyres_concurrent: p.tyres_concurrent,
        driver_change_s: p.driver_change_s,
        driver_concurrent: p.driver_concurrent,
    }
}

pub fn setup(rest: &RestData) -> Vec<SetupValue> {
    rest.setup.iter().map(|s| SetupValue { key: s.key.clone(), value: s.value, min: s.min, max: s.max, text: s.text.clone() }).collect()
}

pub fn env(rest: &RestData) -> Env {
    Env {
        time_scale: rest.time_scale,
        private_qualifying: rest.private_qualifying,
        track_clock_s: rest.track_clock_time,
        ve_current: rest.current_virtual_energy,
        ve_max: rest.max_virtual_energy,
        expected_fuel_per_lap: rest.expected_fuel_consumption,
        expected_ve_per_lap: rest.expected_virtual_energy_consumption,
        penalty_time_s: rest.penalty_time,
        steering_wheel_range_deg: rest.steering_wheel_range,
        pit_estimate: rest.pit_stop_estimate.clone(),
        stint_usage: rest.stint_usage.clone(),
        forecast: rest.forecast.as_ref().map(forecast),
        pit_stop_times: rest.pit_stop_times.as_ref().map(pit_stop_times),
        tyres_available: rest.tyres_available,
        tyres_new: rest.tyres_new,
        compounds: rest.compounds.iter().map(|c| Compound { name: c.name.clone(), optimal_c: c.optimal_c }).collect(),
        setup: setup(rest),
        contacts: rest.contacts.iter().map(|c| Contact { driver: c.driver.clone(), with: c.with.clone(), at_s: c.at_s }).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lmu_reader::rest::RestData;
    use lmu_reader::testing::SnapBuilder;
    use protocol::SessionKind;

    #[test]
    fn nan_becomes_none() {
        let mut b = SnapBuilder::new();
        b.set_telem(0, |t| t.mEngineRPM = f64::NAN);
        assert_eq!(car(&b.snapshot(), &RestData::default(), 0).unwrap().rpm, None);
        assert_eq!(finite(f64::INFINITY), None);
        assert_eq!(finite(1.5), Some(1.5));
    }

    #[test]
    fn kelvin_to_celsius() {
        let mut b = SnapBuilder::new();
        b.set_telem(0, |t| {
            t.mWheel[0].mTemperature = [373.15; 3];
            t.mWheel[1].mBrakeTemp = 773.15;
        });
        let c = car(&b.snapshot(), &RestData::default(), 0).unwrap();
        assert!((c.tyres.surface_c[0].unwrap() - 100.0).abs() < 1e-9);
        assert!((c.brakes.temp_c[1].unwrap() - 500.0).abs() < 1e-9);
    }

    #[test]
    fn speed_is_kmh() {
        let mut b = SnapBuilder::new();
        b.speed_ms(50.0);
        let c = car(&b.snapshot(), &RestData::default(), 0).unwrap();
        assert!((c.speed_kmh.unwrap() - 180.0).abs() < 1e-9);
    }

    #[test]
    fn car_none_for_missing_vehicle() {
        assert!(car(&SnapBuilder::new().snapshot(), &RestData::default(), 5).is_none());
    }

    #[test]
    fn rest_values_reach_car() {
        let rest = RestData { brake_wear: Some([0.9, 0.8, 0.7, 0.6]), aero_damage: Some(0.1), ..RestData::default() };
        let c = car(&SnapBuilder::new().snapshot(), &rest, 0).unwrap();
        assert_eq!(c.brakes.wear[3], Some(0.6));
        assert_eq!(c.damage.aero, Some(0.1));
    }

    #[test]
    fn session_kind_mapping() {
        assert_eq!(session_kind(0), SessionKind::Test);
        assert_eq!(session_kind(1), SessionKind::Practice);
        assert_eq!(session_kind(4), SessionKind::Practice);
        assert_eq!(session_kind(5), SessionKind::Qualify);
        assert_eq!(session_kind(9), SessionKind::Warmup);
        assert_eq!(session_kind(10), SessionKind::Race);
        assert_eq!(session_kind(13), SessionKind::Race);
    }

    #[test]
    fn field_class_positions() {
        let mut b = SnapBuilder::new();
        b.vehicles(3);
        for (i, (class, place)) in [("HY", 2u8), ("GT3", 1), ("HY", 3)].iter().enumerate() {
            b.set_scoring(i, |v| {
                v.mPlace = *place;
                for (d, c) in v.mVehicleClass.iter_mut().zip(class.bytes()) {
                    *d = c as _;
                }
            });
        }
        let f = field(&b.snapshot());
        assert_eq!(f.vehicles.len(), 3);
        assert_eq!(f.vehicles[0].class, "HY");
        assert_eq!(f.vehicles[0].class_position, Some(1));
        assert_eq!(f.vehicles[2].class_position, Some(2));
        assert_eq!(f.vehicles[1].class_position, Some(1));
    }

    #[test]
    fn unset_lap_times_are_none() {
        let f = field(&SnapBuilder::new().snapshot());
        assert_eq!(f.vehicles[0].best_lap_s, None);
        assert_eq!(f.vehicles[0].last_lap_s, None);
    }

    #[test]
    fn sectors_are_split_times() {
        assert_eq!(sectors(30.0, 65.0, 100.0), [Some(30.0), Some(35.0), Some(35.0)]);
        assert_eq!(sectors(-1.0, 65.0, 100.0)[0], None);
        // A lap the game deleted (time -1) shows no sector at all.
        assert_eq!(sectors(30.0, 65.0, -1.0), [None; 3]);
    }

    #[test]
    fn car_reads_track_limits_hybrid_and_optimal_temp() {
        let mut b = SnapBuilder::new();
        b.set_telem(0, |t| {
            t.mTrackLimitsSteps = 6;
            t.mRegen = 120.0;
            t.mSoC = 0.55;
            t.mLiftAndCoastProgress = 40;
            t.mWheel[0].mOptimalTemp = 85.0;
            t.mWheel[1].mOptimalTemp = 358.15;
            t.mWheel[2].mOptimalTemp = 0.0;
        });
        let c = car(&b.snapshot(), &RestData::default(), 0).unwrap();
        assert_eq!(c.track_limits_steps, Some(6));
        assert_eq!(c.hybrid.regen_kw, Some(120.0));
        assert!((c.hybrid.soc.unwrap() - 0.55).abs() < 1e-6);
        assert_eq!(c.hybrid.lift_and_coast, Some(40));
        assert_eq!(c.tyres.optimal_c[0], Some(85.0));
        assert!((c.tyres.optimal_c[1].unwrap() - 85.0).abs() < 1e-3);
        assert_eq!(c.tyres.optimal_c[2], None);
        b.set_telem(0, |t| t.mSoC = 55.0);
        assert!((car(&b.snapshot(), &RestData::default(), 0).unwrap().hybrid.soc.unwrap() - 0.55).abs() < 1e-6);
    }

    #[test]
    fn field_reads_last_sectors_and_track_limit_settings() {
        let mut b = SnapBuilder::new();
        b.set_scoring(0, |v| {
            v.mLastSector1 = 30.0;
            v.mLastSector2 = 65.0;
            v.mLastLapTime = 100.0;
        });
        b.set_info(|i| {
            i.mTrackLimitsStepsPerPoint = 2;
            i.mTrackLimitsStepsPerPenalty = 8;
        });
        let f = field(&b.snapshot());
        assert_eq!(f.vehicles[0].last_sectors_s, [Some(30.0), Some(35.0), Some(35.0)]);
        assert_eq!((f.session.track_limits_steps_per_point, f.session.track_limits_steps_per_penalty), (Some(2), Some(8)));
        b.set_info(|i| {
            i.mTrackLimitsStepsPerPoint = 0;
            i.mTrackLimitsStepsPerPenalty = 0;
        });
        let f = field(&b.snapshot());
        assert_eq!((f.session.track_limits_steps_per_point, f.session.track_limits_steps_per_penalty), (None, None));
    }

    #[test]
    fn field_reads_blue_flag_and_grip() {
        let mut b = SnapBuilder::new();
        b.vehicles(2).set_scoring(1, |v| v.mFlag = 6).set_info(|i| i.mTrackGripLevel = 3);
        let f = field(&b.snapshot());
        assert_eq!(f.vehicles.iter().map(|v| v.blue_flag).collect::<Vec<_>>(), [false, true]);
        assert_eq!(f.session.grip_level, Some(3));
    }

    /// The game gives 11 for a sector without a flag, 1 for a local yellow.
    #[test]
    fn sector_flags_are_1_for_yellow_only() {
        let mut b = SnapBuilder::new();
        b.set_info(|i| i.mSectorFlag = [11, 1, 0]);
        assert_eq!(field(&b.snapshot()).session.sector_flags, [0, 1, 0]);
    }

    #[test]
    fn env_maps_pit_stop_times() {
        let rest = RestData {
            pit_stop_times: Some(rest::PitStopTimes { fuel_fill_lps: Some(3.4), driver_concurrent: true, ..Default::default() }),
            tyres_available: Some(56),
            ..RestData::default()
        };
        let e = env(&rest);
        let p = e.pit_stop_times.unwrap();
        assert_eq!((p.fuel_fill_lps, p.driver_concurrent, p.four_tyres_s), (Some(3.4), true, None));
        assert_eq!(e.tyres_available, Some(56));
    }

    #[test]
    fn env_maps_rest() {
        let rest = RestData { penalty_time: Some(10.0), time_scale: Some(2), ..RestData::default() };
        let e = env(&rest);
        assert_eq!(e.penalty_time_s, Some(10.0));
        assert_eq!(e.time_scale, Some(2));
        assert_eq!(e.forecast, None);
    }
}
