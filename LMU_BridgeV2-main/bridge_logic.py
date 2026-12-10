import json
import sys
import threading
import time

import requests

from lap_tracking import ConsumptionTracker, TelemetryRecorder
from theme import COLORS
from tls_config import bootstrap_tls_env

# --- IMPORTS LOGIQUES ---
try:
    from adapter.rf2_connector import RF2Info
    from adapter.restapi_connector import RestAPIInfo
    from adapter.rf2_data import (
        TelemetryData, ScoringData, RulesData, ExtendedData,
        PitInfoData, WeatherData, PitStrategyData, Vehicle
    )
    from adapter.socket_connector import SocketConnector
except ImportError as e:
    print(f"Erreur d'import critique : {e}")
    sys.exit(1)

VPS_URL = "https://api.racetelemetrybyfbt.com"


def normalize_id(name):
    import re
    safe = re.sub(r'[^a-zA-Z0-9]+', '-', name).strip('-').lower()
    return safe


class MockParentAPI:
    def __init__(self):
        self.identifier = "LMU"
        self.isActive = True

class BridgeLogic:
    def __init__(self, log_callback, status_callback, vps_status_callback=None):
        self.log = log_callback
        bootstrap_tls_env(self.log)
        self.set_status = status_callback
        self.set_vps_status = vps_status_callback if vps_status_callback else status_callback
        self.running = False;
        self.debug_mode = False;
        self.connector = None;
        self.rf2_info = None;
        self.rest_info = None;
        self.thread = None;
        self.line_up_name = "";
        self.team_id = "";
        self.driver_pseudo = "";
        self.password = ""
        self.tracker = ConsumptionTracker(self.log);
        self.session_id = 0;
        self.recorder = None;
        self.analysis_enabled = False

    def set_debug(self, enabled):
        self.debug_mode = enabled
        self.log(f"🔧 Mode Debug : {'ACTIVÉ' if enabled else 'DÉSACTIVÉ'}")

    def connect_vps(self, username, password):
        if self.connector: self.connector.disconnect()
        try:
            self.set_vps_status("CONNEXION...", COLORS["warning"])
            self.connector = SocketConnector(VPS_URL, port=None, username=username, password=password, log_callback=self.log)
            self.connector.connect()
            time.sleep(2)
            if self.connector.is_connected:
                self.set_vps_status("CONNECTÉ", COLORS["success"])
                return True
            else:
                self.log("❌ Échec Authentification (Check Logs)")
                self.set_vps_status("OFFLINE", COLORS["danger"])
                return False
        except Exception as e:
            self.log(f"❌ Erreur VPS: {e}")
            self.set_vps_status("OFFLINE", COLORS["danger"])
            return False

    def start_loop(self, line_up_name, driver_pseudo, password, analysis_enabled):
        self.session_id += 1;
        current_session_id = self.session_id
        self.line_up_name = line_up_name;
        self.team_id = normalize_id(line_up_name);
        self.driver_pseudo = driver_pseudo
        self.password = password
        self.analysis_enabled = analysis_enabled;
        self.running = True;
        self.tracker.reset()

        self.log(f"📊 Analyse : {'ON' if analysis_enabled else 'OFF'}")
        self.thread = threading.Thread(target=self._run, args=(current_session_id,), daemon=True)
        self.thread.start()

    def stop(self):
        self.running = False;
        self.session_id += 1
        try:
            if self.rf2_info: self.rf2_info.stop()
            if self.rest_info: self.rest_info.stop()
            if self.connector: self.connector.disconnect()
        except Exception:
            pass
        self.rf2_info = None
        self.rest_info = None
        self.thread = None
        self.set_status("OFFLINE", COLORS["text_dim"])
        self.set_vps_status("OFFLINE", COLORS["text_dim"])
        self.log("⏹️ Bridge arrêté.")

    def _run(self, my_session_id):
        self.log("🚀 En attente du jeu...");
        self.set_status("WAITING GAME...", COLORS["warning"])
        pit_strategy = PitStrategyData(port=6397);
        mock_parent = MockParentAPI();
        self.rest_info = RestAPIInfo(mock_parent)

        # CONFIGURATION RESTAPI COMPLÈTE
        self.rest_info.setConnection({
            "url_host": "localhost",
            "url_port_lmu": 6397,
            "connection_timeout": 1.0,
            "connection_retry": 3,
            "connection_retry_delay": 2,
            "restapi_update_interval": 50,  # Intervalle requis
            "enable_restapi_access": True,
            "enable_weather_info": True,
            "enable_session_info": True,
            "enable_garage_setup_info": True,
            "enable_vehicle_info": True,
            "enable_energy_remaining": True
        })

        telemetry = scoring = rules = extended = pit_info = weather = vehicle_helper = None
        last_game_check = 0;
        last_update_time = 0;
        last_scoring_time = 0;
        last_slow_time = 0;
        last_presence_time = 0;
        UPDATE_RATE = 0.05  # 20 Hz: own car telemetry
        SCORING_RATE = 0.5  # 2 Hz: whole field, rules, pit, restapi
        SLOW_RATE = 5.0  # every 5 s: weather, forecast, extended
        PRESENCE_RATE = 1.0;
        last_session_type = -1
        current_history_id = f"{self.team_id}_WAITING";
        self.recorder = TelemetryRecorder(VPS_URL, current_history_id)
        vehicle_trackers = {}
        # Valeurs mises en cache entre deux envois "scoring" (tier 2 Hz)
        l_laps = 0
        l_avg = 0
        my_pos = 0

        while self.running:
            if self.session_id != my_session_id: break
            current_time = time.time()

            if self.rf2_info is None:
                if not self.running: break
                if current_time - last_game_check > 5.0:
                    try:
                        self.rf2_info = RF2Info();
                        self.rf2_info.start();
                        self.rest_info.start()
                        self.log("🎮 Jeu connecté !");
                        self.set_status("CONNECTED", COLORS["success"])

                        # INSTANCIATION DES MODULES
                        telemetry = TelemetryData(self.rf2_info, self.rest_info);
                        scoring = ScoringData(self.rf2_info)
                        rules = RulesData(self.rf2_info);
                        extended = ExtendedData(self.rf2_info);
                        pit_info = PitInfoData(self.rf2_info);
                        weather = WeatherData(self.rf2_info, self.rest_info);
                        vehicle_helper = Vehicle(self.rf2_info);
                        self.tracker.reset();
                        vehicle_trackers = {}
                        last_scoring_time = 0
                        last_slow_time = 0
                    except Exception as e:
                        self.log(f"❌ Erreur connexion jeu: {e}")
                        self.rf2_info = None
                    last_game_check = current_time
                time.sleep(0.1);
                continue

            try:
                if not self.running: break
                status = vehicle_helper.get_local_driver_status()
                idx = status.get('vehicle_index', -1)
                current_sess_name = "TEST";
                current_sess_type = 0

                # Présence: on garde la visibilité des connectés même sans roulage.
                if current_time - last_presence_time > PRESENCE_RATE:
                    driver_state = "CONNECTED_IDLE"
                    if status.get('is_driving'):
                        driver_state = "CONNECTED_DRIVING"
                        try:
                            scor_local = scoring.get_vehicle_scoring(idx) if (scoring and idx >= 0) else {}
                            if scor_local.get('in_pits', 0) == 1:
                                driver_state = "PIT"
                        except Exception:
                            pass
                    elif self.rf2_info and self.rf2_info.isPaused:
                        driver_state = "SPECTATE"

                    presence_payload = {
                        "teamId": self.team_id,
                        "driverId": self.driver_pseudo,
                        "driverName": status.get('driver_name', self.driver_pseudo),
                        "state": driver_state,
                        "isDriving": bool(status.get('is_driving', False)),
                        "vehicleIndex": idx,
                        "session": current_sess_name,
                        "ts": int(current_time * 1000)
                    }
                    if self.connector:
                        self.connector.send_presence(presence_payload)
                    last_presence_time = current_time

                if self.rf2_info and scoring:
                    try:
                        current_sess_type = scoring.session_type()
                        if 1 <= current_sess_type <= 4:
                            current_sess_name = "PRACTICE"
                        elif 5 <= current_sess_type <= 8:
                            current_sess_name = "QUALIFY"
                        elif current_sess_type == 9:
                            current_sess_name = "WARMUP"
                        elif current_sess_type >= 10:
                            current_sess_name = "RACE"

                        if current_sess_type != last_session_type:
                            current_history_id = f"{self.team_id}_{current_sess_name}_{int(time.time())}"
                            self.log(f"🏁 Session : {current_sess_name}")
                            if self.recorder: self.recorder.team_id = current_history_id
                            vehicle_trackers = {}
                            last_scoring_time = 0
                            last_slow_time = 0
                            if self.analysis_enabled:
                                try:
                                    requests.post(f"{VPS_URL}/api/sessions/start",
                                                  json={"sessionId": current_history_id,
                                                        "driver": status.get('driver_name', self.driver_pseudo),
                                                        "circuit": scoring.track_name() if scoring else "Unknown"},
                                                  timeout=2)
                                except Exception:
                                    pass
                            last_session_type = current_sess_type
                    except Exception:
                        pass

                if self.rf2_info and scoring:
                    self.recorder.driver_name = status.get('driver_name', 'Unknown')
                    self.recorder.track_name = scoring.track_name() if scoring else "Unknown"

                if status['is_driving'] and (current_time - last_update_time > UPDATE_RATE):
                    game_driver = status['driver_name']
                    curr_fuel = telemetry.fuel_level(idx);
                    curr_ve = telemetry.virtual_energy(idx);
                    curr_lap = telemetry.lap_number(idx)
                    try:
                        if self.analysis_enabled: self.recorder.update(curr_lap, idx, telemetry, vehicle_helper,
                                                                       scoring)
                    except Exception as e:
                        self.log(f"ERREUR RECORDER: {e}")

                    # Tiers d'envoi : fast (chaque tick), scoring (2 Hz), slow (5 s)
                    send_scoring = current_time - last_scoring_time >= SCORING_RATE
                    send_slow = current_time - last_slow_time >= SLOW_RATE

                    # MÉTÉO (tier slow)
                    forecast_data = []
                    if send_slow:
                        try:
                            if hasattr(weather, 'forecast'):
                                raw_f = weather.forecast();
                                k = 'race'
                                if current_sess_type < 5:
                                    k = 'practice'
                                elif current_sess_type < 9:
                                    k = 'qualify'

                                # DEBUG
                                if self.debug_mode and not raw_f:
                                    self.log(f"⚠️ Météo vide. Vérifiez l'API REST.")

                                for node in raw_f.get(k, []):
                                    try:
                                        forecast_data.append({
                                            "rain": float(node.get("rain_chance", 0.0)) / 100.0,
                                            "cloud": min(max(float(node.get("sky", 0)), 0) / 4.0, 1.0),
                                            "temp": float(node.get("temp", 0.0))
                                        })
                                    except (TypeError, ValueError):
                                        continue
                        except Exception as e:
                            if self.debug_mode: self.log(f"Erreur Météo: {e}")

                    scor_veh = {}
                    try:
                        scor_veh = scoring.get_vehicle_scoring(idx); in_pits = (scor_veh.get('in_pits', 0) == 1)
                    except Exception:
                        in_pits = False
                    try:
                        car_state = telemetry.car_state(idx)
                    except Exception:
                        car_state = {}
                    try:
                        turbo_pressure = telemetry.turbo_pressure(idx)
                    except Exception:
                        turbo_pressure = 0.0
                    try:
                        lv_x, lv_y, lv_z = telemetry.local_velocity(idx)
                    except Exception:
                        lv_x, lv_y, lv_z = 0.0, 0.0, 0.0
                    try:
                        la_x, la_y, la_z = telemetry.local_acceleration(idx)
                    except Exception:
                        la_x, la_y, la_z = 0.0, 0.0, 0.0
                    try:
                        lra_x, lra_y, lra_z = telemetry.local_rot_acceleration(idx)
                    except Exception:
                        lra_x, lra_y, lra_z = 0.0, 0.0, 0.0
                    try:
                        engine_torque = telemetry.engine_torque(idx)
                    except Exception:
                        engine_torque = 0.0
                    try:
                        steering_shaft_torque = telemetry.steering_shaft_torque(idx)
                    except Exception:
                        steering_shaft_torque = 0.0
                    rest_api_data = {}
                    if send_scoring:
                        try:
                            rest_tlm = self.rest_info.telemetry if self.rest_info else None
                            rest_api_data = {
                                "time_scale": getattr(rest_tlm, "timeScale", 1),
                                "track_clock_time": getattr(rest_tlm, "trackClockTime", -1.0),
                                "private_qualifying": getattr(rest_tlm, "privateQualifying", 0),
                                "steering_wheel_range": getattr(rest_tlm, "steeringWheelRange", 0.0),
                                "current_virtual_energy": getattr(rest_tlm, "currentVirtualEnergy", 0.0),
                                "max_virtual_energy": getattr(rest_tlm, "maxVirtualEnergy", 0.0),
                                "expected_fuel_consumption": getattr(rest_tlm, "expectedFuelConsumption", 0.0),
                                "expected_virtual_energy_consumption": getattr(rest_tlm, "expectedVirtualEnergyConsumption", 0.0),
                                "aero_damage": getattr(rest_tlm, "aeroDamage", -1.0),
                                "penalty_time": getattr(rest_tlm, "penaltyTime", 0.0),
                                "suspension_damage": getattr(rest_tlm, "suspensionDamage", (0.0, 0.0, 0.0, 0.0)),
                                "stint_usage": getattr(rest_tlm, "stintUsage", {}),
                                "pit_stop_estimate": getattr(rest_tlm, "pitStopEstimate", (0.0, 0.0, 0.0, 0.0, 0)),
                            }
                        except Exception:
                            rest_api_data = {}
                    try:
                        flats = telemetry.tire_flat(idx)
                    except Exception:
                        flats = [False, False, False, False]
                    try:
                        detached = telemetry.wheel_detached(idx)
                    except Exception:
                        detached = [False, False, False, False]
                    try:
                        dents = telemetry.dents(idx)
                    except Exception:
                        dents = [0, 0, 0, 0, 0, 0, 0, 0]
                    try:
                        overheating = telemetry.overheating(idx)
                    except Exception:
                        overheating = False
                    self.tracker.update(curr_lap, curr_fuel, curr_ve, in_pits);
                    stats = self.tracker.get_stats()

                    oil_t = 0.0
                    water_t = 0.0
                    try:
                        oil_t = telemetry.temp_oil(idx)
                        water_t = telemetry.temp_water(idx)
                    except Exception as e:
                        if int(time.time()) % 5 == 0:
                            print(f"⚠️ Erreur Températures : {e}")
                        pass

                    time_info = scoring.time_info();
                    time_info['session'] = current_sess_name

                    # SCORING (tier 2 Hz) : tout le champ, positions, leader
                    all_vehicles = []
                    if send_scoring:
                        try:
                            for i in range(scoring.vehicle_count()):
                                v = scoring.get_vehicle_scoring(i)
                                vid = v.get('id')
                                if vid is None:
                                    continue
                                v_pit = (v.get('in_pits') == 1)
                                v_laps = v.get('laps', 0);
                                pit_c = v.get('pit_stops', 0)
                                if vid not in vehicle_trackers: vehicle_trackers[vid] = {
                                    'last_pit_lap': v_laps if v_laps > 0 else 0, 'was_in_pits': v_pit, 'pit_count': pit_c}
                                tr = vehicle_trackers[vid]
                                if not tr['was_in_pits'] and v_pit: tr['pit_count'] += 1
                                if tr['was_in_pits'] and not v_pit: tr['last_pit_lap'] = v_laps
                                tr['was_in_pits'] = v_pit
                                if pit_c > tr['pit_count']: tr['pit_count'] = pit_c
                                if tr['last_pit_lap'] > v_laps: tr['last_pit_lap'] = 0
                                v['stint_laps'] = max(0, v_laps - tr['last_pit_lap']);
                                v['pit_stops'] = tr['pit_count']
                                all_vehicles.append(v)
                        except Exception:
                            pass

                        leader = next((v for v in all_vehicles if v['position'] == 1), None);
                        l_laps = leader['laps'] if leader else 0
                        elapsed = time_info.get("current", 0);
                        l_avg = 0
                        if l_laps > 0 and elapsed > 0: l_avg = elapsed / l_laps

                        my_pos = scor_veh.get('position', 0);
                        my_cls = scor_veh.get('class', '')
                        c_vehs = [v for v in all_vehicles if v.get('class') == my_cls]
                        c_vehs.sort(key=lambda x: x.get('position', 999))
                        for i, v in enumerate(c_vehs):
                            if v['id'] == scor_veh.get('id'): my_pos = i + 1; break
                    scor_veh['classPosition'] = my_pos

                    # FAST : envoyé à chaque tick
                    payload = {
                        "teamId": self.team_id, "driverName": game_driver, "activeDriverId": self.driver_pseudo,
                        "lastLapFuelConsumption": stats["lastLapFuelConsumption"],
                        "averageConsumptionFuel": stats["averageConsumptionFuel"],
                        "lastLapVEConsumption": stats["lastLapVEConsumption"],
                        "averageConsumptionVE": stats["averageConsumptionVE"],
                        "sessionTimeRemainingSeconds": max(0, time_info.get("end", 0) - time_info.get("current", 0)),
                        "telemetry": {
                            "gear": telemetry.gear(idx), "rpm": telemetry.rpm(idx),
                            "speed": vehicle_helper.speed(idx), "maxRpm": telemetry.rpm_max(idx),
                            "fuel": curr_fuel, "fuelCapacity": telemetry.fuel_capacity(idx),
                            "inputs": {"thr": telemetry.input_throttle(idx), "brk": telemetry.input_brake(idx),
                                       "clt": telemetry.input_clutch(idx), "str": telemetry.input_steering(idx)},
                            "brake_bias": car_state.get("brake_bias", 0.0),
                            "car_state": {
                                "speed_limiter": bool(car_state.get("speed_limiter", False)),
                                "headlights": bool(car_state.get("headlights", False)),
                                "ignition": int(car_state.get("ignition", 0)),
                                "drs": bool(car_state.get("drs", False)),
                                "attack_mode": int(car_state.get("attack_mode", 0))
                            },
                            "turbo_pressure": turbo_pressure,
                            "engine_torque": engine_torque,
                            "steering_shaft_torque": steering_shaft_torque,
                            "local_velocity": {"x": lv_x, "y": lv_y, "z": lv_z},
                            "local_acceleration": {"x": la_x, "y": la_y, "z": la_z},
                            "local_rot_acceleration": {"x": lra_x, "y": lra_y, "z": lra_z},
                            "vehicle_health": {
                                "overheating": bool(overheating),
                                "tire_flat_count": sum(1 for x in flats if x),
                                "wheel_detached_count": sum(1 for x in detached if x),
                                "dents_max": max(dents) if dents else 0,
                                "by_wheel": {
                                    "fl": {"flat": bool(flats[0]) if len(flats) > 0 else False,
                                           "detached": bool(detached[0]) if len(detached) > 0 else False},
                                    "fr": {"flat": bool(flats[1]) if len(flats) > 1 else False,
                                           "detached": bool(detached[1]) if len(detached) > 1 else False},
                                    "rl": {"flat": bool(flats[2]) if len(flats) > 2 else False,
                                           "detached": bool(detached[2]) if len(detached) > 2 else False},
                                    "rr": {"flat": bool(flats[3]) if len(flats) > 3 else False,
                                           "detached": bool(detached[3]) if len(detached) > 3 else False}
                                }
                            },
                            "temps": {"oil": oil_t, "water": water_t},
                            "tires": {"temp": telemetry.tire_temps(idx), "press": telemetry.tire_pressure(idx),
                                      "wear": telemetry.tire_wear(idx), "brake_wear": telemetry.brake_wear(idx),
                                      "type": telemetry.surface_type(idx), "brake_temp": telemetry.brake_temp(idx),
                                      "compounds": telemetry.tire_compound_name(idx)},
                            "electric": telemetry.electric_data(idx), "virtual_energy": curr_ve,
                            "max_virtual_energy": 100.0,
                            "lmu_electronics": telemetry.lmu_electronics(idx),
                            "lmu_extra": telemetry.lmu_extra_telemetry(idx),
                            "lmu_wheels_extra": telemetry.lmu_wheels_extra(idx),
                            "leaderLaps": l_laps, "leaderAvgLapTime": l_avg, "position": my_pos,
                            "lastLap": telemetry.id(idx)
                        }
                    }
                    if send_scoring:
                        payload.update({
                            "restapi": rest_api_data,
                            "scoring": {"track": scoring.track_name(), "time": time_info, "flags": scoring.flag_state(),
                                        "weather": scoring.weather_env(), "vehicles": all_vehicles,
                                        "vehicle_data": scor_veh, "length": scoring.track_length(),
                                        "lmu_scoring_extra": scoring.lmu_scoring_extra()
                                        # =============================
                                        },
                            "rules": {"sc": rules.sc_info(), "yellow": rules.yellow_flag(),
                                      "my_status": rules.participant_status(idx)},
                            "pit": {"menu": pit_info.menu_status(), "strategy": pit_strategy.pit_estimate()},
                        })
                    if send_slow:
                        payload.update({
                            "weatherForecast": forecast_data,
                            "weather_det": weather.info(),
                            "extended": {"physics": extended.physics_options(), "pit_limit": extended.pit_limit()}
                        })

                    if self.running and self.session_id == my_session_id:
                        if self.connector: self.connector.send_telemetry(payload)
                        last_update_time = current_time
                        if send_scoring: last_scoring_time = current_time
                        if send_slow: last_slow_time = current_time
                        self.set_status(f"LIVE | POS: P{my_pos} | DRIVER: {game_driver}", COLORS["accent"])

                        # --- GESTION DU LOG DEBUG POUR LE PAYLOAD ---
                        if self.debug_mode:
                            # On n'affiche le payload complet que toutes les 3 secondes pour ne pas freezer l'appli
                            if int(current_time) % 3 == 0 and getattr(self, '_last_debug_payload', 0) != int(
                                    current_time):
                                self._last_debug_payload = int(current_time)
                                # Extrait juste les nouvelles données pour le visuel Debug, ou tout le payload si vous préférez :
                                debug_str = json.dumps({
                                    "brake_bias": payload["telemetry"].get("brake_bias"),
                                    "car_state": payload["telemetry"].get("car_state"),
                                    "turbo_pressure": payload["telemetry"].get("turbo_pressure"),
                                    "local_velocity": payload["telemetry"].get("local_velocity"),
                                    "vehicle_health": payload["telemetry"].get("vehicle_health"),
                                    "electronics": payload["telemetry"]["lmu_electronics"],
                                    "lmu_extra": payload["telemetry"]["lmu_extra"],
                                    "scoring_extra": payload.get("scoring", {}).get("lmu_scoring_extra"),
                                    "lmu_wheels_extra" : payload["telemetry"]["lmu_wheels_extra"],
                                }, indent=2, default=str)
                                self.log(f"📦 [DEBUG PAYLOAD (Nouveautés LMU)]\n{debug_str}")
                elif not status['is_driving']:
                    if self.rf2_info and self.rf2_info.isPaused:
                        self.set_status("PLUGIN INACTIF OU JEU NON ACTIF", COLORS["warning"])
                    else:
                        self.set_status("EN ATTENTE (PIT / SPECTATE)", COLORS["text_dim"])
                    time.sleep(0.5)

            except Exception as e:
                if self.running and self.session_id == my_session_id:
                    self.log(f"⚠️ Erreur: {e}");
                    time.sleep(1.0)
                    try:
                        if self.rf2_info: self.rf2_info.stop()
                    except Exception:
                        pass
                    self.rf2_info = None;
                    self.set_status("RECONNECTING...", COLORS["warning"])
                else:
                    break
            time.sleep(0.01)
