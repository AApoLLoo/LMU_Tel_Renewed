import threading
import time

import requests


class ConsumptionTracker:
    def __init__(self, log_func):
        self.log = log_func;
        self.reset()

    def reset(self):
        self.last_lap = -1;
        self.fuel_start = -1.0;
        self.ve_start = -1.0
        self.fuel_last = 0.0;
        self.fuel_avg = 0.0;
        self.fuel_samples = 0
        self.ve_last = 0.0;
        self.ve_avg = 0.0;
        self.ve_samples = 0

    def update(self, current_lap, current_fuel, current_ve, in_pits):
        if self.last_lap == -1 or current_lap < self.last_lap:
            self.last_lap = current_lap;
            self.fuel_start = current_fuel;
            self.ve_start = current_ve
            return
        if current_lap > self.last_lap:
            fuel_delta = self.fuel_start - current_fuel
            ve_delta = self.ve_start - current_ve
            if not in_pits and fuel_delta > 0.01:
                self.fuel_last = fuel_delta;
                self.fuel_samples += 1
                self.fuel_avg = self.fuel_avg + (fuel_delta - self.fuel_avg) / self.fuel_samples
                self.log(f"🏁 Tour {self.last_lap} terminé | Conso: {fuel_delta:.2f}L")
                if ve_delta > 0.01:
                    self.ve_last = ve_delta;
                    self.ve_samples += 1
                    self.ve_avg = self.ve_avg + (ve_delta - self.ve_avg) / self.ve_samples
            self.last_lap = current_lap;
            self.fuel_start = current_fuel;
            self.ve_start = current_ve

    def get_stats(self):
        return {"lastLapFuelConsumption": round(self.fuel_last, 2), "averageConsumptionFuel": round(self.fuel_avg, 2),
                "lastLapVEConsumption": round(self.ve_last, 2), "averageConsumptionVE": round(self.ve_avg, 2)}


class TelemetryRecorder:
    def __init__(self, api_url, team_id):
        self.api_url = api_url;
        self.team_id = team_id;
        self.buffer = [];
        self.current_lap = -1;
        self.driver_name = "Unknown";
        self.track_name = "Unknown";
        self.last_dist = -1;
        self.lap_start_fuel = 0.0;
        self.lap_start_ve = 0.0;
        self.lap_samples_count = 0;
        self.lap_speed_sum = 0.0

    def update(self, lap_number, vehicle_idx, telemetry, vehicle, scoring):
        # === DÉTECTION TRANSITION ENTRE LAPS ===
        if self.current_lap != -1 and lap_number > self.current_lap:
            last_lap_time = 0
            lap_invalidated = False
            lap_weather = {}

            if hasattr(scoring, 'get_vehicle_scoring'):
                for _ in range(10):
                    v_data = scoring.get_vehicle_scoring(vehicle_idx)
                    laps_completed = v_data.get('laps', -1)
                    t_time = v_data.get('last_lap', 0)
                    if laps_completed >= self.current_lap and t_time > 0:
                        last_lap_time = t_time;
                        break
                    time.sleep(0.05)

            # Récupère infos LMU sur invalidation
            try:
                lmu_extra = telemetry.lmu_extra_telemetry(vehicle_idx)
                lap_invalidated = lmu_extra.get('lap_invalidated', False)
            except Exception:
                lap_invalidated = False

            # Récupère météo
            try:
                lap_weather = scoring.weather_env()
            except Exception:
                lap_weather = {}

            self.flush_lap(self.current_lap, last_lap_time, lap_invalidated, lap_weather)
            self.buffer = [];
            self.last_dist = -1
            self.lap_samples_count = 0
            self.lap_speed_sum = 0.0

        self.current_lap = lap_number

        # === RÉCUPÈRE INFOS LAP ET POSITION ===
        dist = 0
        try:
            if hasattr(telemetry, 'lap_distance'):
                dist = telemetry.lap_distance(vehicle_idx)
        except Exception:
            pass

        if (dist == 0 or dist is None) and hasattr(scoring, 'get_vehicle_scoring'):
            try:
                v_data = scoring.get_vehicle_scoring(vehicle_idx);
                dist = v_data.get('lap_dist', 0)
                in_pits = v_data.get('in_pits', 0) == 1
            except Exception:
                in_pits = False
        else:
            in_pits = False

        # === POSITION XZ POUR TRACK MAP ===
        try:
            scor_veh = scoring.get_vehicle_scoring(vehicle_idx)
            pos_x = scor_veh.get('x', 0.0)
            pos_z = scor_veh.get('z', 0.0)
        except Exception:
            pos_x, pos_z = 0.0, 0.0

        # === CONDITIONS RECORDING ===
        speed = vehicle.speed(vehicle_idx)
        steering = abs(telemetry.input_steering(vehicle_idx))

        # Seuil de sampling adaptatif: plus fin en virage (steering > 0.15)
        sampling_threshold = 0.5 if steering > 0.15 else 2.0

        # Valide que vitesse > 5 km/h et pas en pits
        if speed > 5 and not in_pits:
            if self.last_dist == -1 or abs(dist - self.last_dist) > sampling_threshold:
                self.buffer.append({
                    "d": round(dist, 1), "s": round(speed, 1),
                    "x": round(pos_x, 1), "z": round(pos_z, 1),
                    "t": round(telemetry.input_throttle(vehicle_idx) * 100, 0),
                    "b": round(telemetry.input_brake(vehicle_idx) * 100, 0),
                    "g": telemetry.gear(vehicle_idx),
                    "ut": round(telemetry.unfiltered_throttle(vehicle_idx) * 100, 0),
                    "ub": round(telemetry.unfiltered_brake(vehicle_idx) * 100, 0),
                    "uc": round(telemetry.unfiltered_clutch(vehicle_idx) * 100, 0),
                    "w": round(steering, 2),
                    "f": round(telemetry.fuel_level(vehicle_idx), 2),
                    "r": round(telemetry.rpm(vehicle_idx), 0),
                    "ve": round(telemetry.virtual_energy(vehicle_idx), 1),
                    "tw": round(telemetry.tire_wear(vehicle_idx)[0], 1),
                    "drag": round(telemetry.drag(vehicle_idx), 1),
                    "df_f": round(telemetry.downforce_front(vehicle_idx), 1),
                    "df_r": round(telemetry.downforce_rear(vehicle_idx), 1),
                    "susp_def": [round(x, 4) for x in telemetry.suspension_deflection(vehicle_idx)],
                    "rh": [round(x, 4) for x in telemetry.ride_height(vehicle_idx)],
                    "susp_f": [round(x, 0) for x in telemetry.suspension_force(vehicle_idx)],
                    "brk_tmp": [round(x, 1) for x in telemetry.brake_temp(vehicle_idx)],
                    "brk_prs": [round(x, 3) for x in telemetry.brake_pressure_list(vehicle_idx)],
                    "lat_f": [round(x, 0) for x in telemetry.lateral_force(vehicle_idx)],
                    "long_f": [round(x, 0) for x in telemetry.longitudinal_force(vehicle_idx)],
                    "t_load": [round(x, 0) for x in telemetry.tire_load(vehicle_idx)],
                    "t_temp_c": [round(x, 1) for x in telemetry.tire_carcass_temp(vehicle_idx)],
                    "t_temp_i": [round(x, 1) for x in telemetry.tire_inner_layer_temp(vehicle_idx)]
                })
                self.last_dist = dist
                self.lap_samples_count += 1
                self.lap_speed_sum += speed
                if len(self.buffer) > 5000:
                    self.buffer = self.buffer[-5000:]

    def flush_lap(self, lap_num, lap_time, lap_invalidated=False, lap_weather=None):
        if not self.buffer or len(self.buffer) < 50: return

        avg_speed = self.lap_speed_sum / self.lap_samples_count if self.lap_samples_count > 0 else 0.0

        payload = {
            "sessionId": self.team_id,
            "lapNumber": lap_num,
            "driver": self.driver_name,
            "lapTime": lap_time,
            "invalidated": lap_invalidated,
            "avgSpeed": round(avg_speed, 1),
            "samplesCount": self.lap_samples_count,
            "weather": lap_weather if lap_weather else {},
            "samples": self.buffer
        }

        def send():
            try:
                requests.post(f"{self.api_url}/api/telemetry/lap", json=payload,
                              headers={"Content-Type": "application/json"}, timeout=5)
            except Exception:
                pass

        threading.Thread(target=send, daemon=True).start()
