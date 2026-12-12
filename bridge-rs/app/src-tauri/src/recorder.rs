//! Lap trace sampling for analysis (same rules as the Python TelemetryRecorder).

use crate::convert::scoring_for;
use lmu_reader::Snapshot;
use protocol::{LapCompleted, LapSample, LapUpload};

const MIN_SPEED_KMH: f64 = 5.0;
const STEP_M: f64 = 2.0;
const STEP_CORNER_M: f64 = 0.5;
const CORNER_STEERING: f64 = 0.15;
const MAX_SAMPLES: usize = 5000;
const MIN_SAMPLES: usize = 50;
const KELVIN: f64 = 273.15;

#[derive(Default)]
pub struct LapRecorder {
    samples: Vec<LapSample>,
    last_dist: Option<f64>,
    speed_sum: f64,
}

impl LapRecorder {
    pub fn len(&self) -> usize {
        self.samples.len()
    }

    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }

    pub fn sample(&mut self, snap: &Snapshot, idx: usize) {
        let Some(t) = snap.telemetry(idx) else { return };
        let Some(s) = scoring_for(snap, t.mID) else { return };
        let [vx, vy, vz] = { t.mLocalVel }.xyz();
        let speed = (vx * vx + vy * vy + vz * vz).sqrt() * 3.6;
        if !(speed > MIN_SPEED_KMH) || s.mInPits {
            return;
        }
        let dist = s.mLapDist;
        let steering = t.mFilteredSteering.abs();
        let step = if steering > CORNER_STEERING { STEP_CORNER_M } else { STEP_M };
        if self.last_dist.is_some_and(|last| (dist - last).abs() <= step) {
            return;
        }
        let w = { t.mWheel };
        let wh = |f: &dyn Fn(usize) -> f64| [f(0), f(1), f(2), f(3)];
        let [x, _, z] = { s.mPos }.xyz();
        if self.samples.len() == MAX_SAMPLES {
            self.samples.remove(0);
        }
        self.samples.push(LapSample {
            distance_m: dist,
            speed_kmh: speed,
            x,
            z,
            throttle: t.mFilteredThrottle,
            brake: t.mFilteredBrake,
            throttle_raw: t.mUnfilteredThrottle,
            brake_raw: t.mUnfilteredBrake,
            clutch_raw: t.mUnfilteredClutch,
            steering: t.mFilteredSteering,
            gear: t.mGear,
            rpm: t.mEngineRPM,
            fuel_l: t.mFuel,
            ve_fraction: Some(t.mVirtualEnergy as f64).filter(|v| v.is_finite()),
            tyre_wear: wh(&|i| w[i].mWear),
            drag: t.mDrag,
            downforce_front: t.mFrontDownforce,
            downforce_rear: t.mRearDownforce,
            suspension_deflection: wh(&|i| w[i].mSuspensionDeflection),
            ride_height: wh(&|i| w[i].mRideHeight),
            suspension_force: wh(&|i| w[i].mSuspForce),
            brake_temp_c: wh(&|i| w[i].mBrakeTemp - KELVIN),
            brake_pressure: wh(&|i| w[i].mBrakePressure),
            lateral_force: wh(&|i| w[i].mLateralForce),
            longitudinal_force: wh(&|i| w[i].mLongitudinalForce),
            tyre_load: wh(&|i| w[i].mTireLoad),
            tyre_carcass_c: wh(&|i| w[i].mTireCarcassTemperature - KELVIN),
            tyre_inner_layer_c: wh(&|i| { w[i].mTireInnerLayerTemperature }.iter().sum::<f64>() / 3.0 - KELVIN),
        });
        self.last_dist = Some(dist);
        self.speed_sum += speed;
    }

    /// Hands over the finished lap and starts a new one. `None` if too few points were recorded.
    pub fn finish_lap(&mut self, lap: &LapCompleted, driver_name: &str) -> Option<LapUpload> {
        let done = std::mem::take(self);
        (done.samples.len() >= MIN_SAMPLES).then(|| LapUpload {
            session_id: lap.session_id.clone(),
            lap: lap.lap,
            driver_name: driver_name.to_string(),
            lap_time: lap.lap_time,
            invalidated: lap.invalidated,
            avg_speed_kmh: done.speed_sum / done.samples.len() as f64,
            samples: done.samples,
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use lmu_reader::testing::SnapBuilder;
    use protocol::LapCompleted;

    fn lap_done() -> LapCompleted {
        LapCompleted { session_id: "s".into(), lap: 3, lap_time: Some(200.0), fuel_used: None, ve_used: None, invalidated: false, pit_lap: false, sectors_s: [None; 3], tyre_wear: [None; 4], stationary_s: None }
    }

    fn feed(r: &mut LapRecorder, b: &mut SnapBuilder, dists: impl Iterator<Item = f64>) {
        for d in dists {
            b.lap_dist(d);
            r.sample(&b.snapshot(), 0);
        }
    }

    #[test]
    fn recorder_skips_slow_and_pits() {
        let mut r = LapRecorder::default();
        let mut b = SnapBuilder::new();
        b.speed_ms(3.0 / 3.6);
        feed(&mut r, &mut b, (0..10).map(|i| i as f64 * 10.0));
        assert_eq!(r.len(), 0);
        b.speed_ms(50.0).in_pits(true);
        feed(&mut r, &mut b, (0..10).map(|i| i as f64 * 10.0));
        assert_eq!(r.len(), 0);
    }

    #[test]
    fn recorder_samples_finer_in_corners() {
        let mut r = LapRecorder::default();
        let mut b = SnapBuilder::new();
        b.speed_ms(30.0).steering(0.5);
        feed(&mut r, &mut b, [0.0, 1.0].into_iter());
        assert_eq!(r.len(), 2);
        b.steering(0.0);
        feed(&mut r, &mut b, [2.0].into_iter());
        assert_eq!(r.len(), 2);
    }

    #[test]
    fn short_lap_is_not_uploaded() {
        let mut r = LapRecorder::default();
        let mut b = SnapBuilder::new();
        b.speed_ms(50.0);
        feed(&mut r, &mut b, (0..49).map(|i| i as f64 * 10.0));
        assert!(r.finish_lap(&lap_done(), "Max").is_none());
    }

    #[test]
    fn full_lap_is_uploaded_and_reset() {
        let mut r = LapRecorder::default();
        let mut b = SnapBuilder::new();
        b.speed_ms(50.0).fuel(40.0);
        feed(&mut r, &mut b, (0..60).map(|i| i as f64 * 10.0));
        let up = r.finish_lap(&lap_done(), "Max").unwrap();
        assert_eq!(up.samples.len(), 60);
        assert_eq!(up.lap, 3);
        assert!((up.avg_speed_kmh - 180.0).abs() < 1e-6);
        assert_eq!(up.samples[5].distance_m, 50.0);
        assert_eq!(up.samples[0].fuel_l, 40.0);
        assert_eq!(r.len(), 0);
    }
}
