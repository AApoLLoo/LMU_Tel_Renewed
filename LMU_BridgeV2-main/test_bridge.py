"""Bridge unit tests (stdlib only). Run: py -3 -m unittest test_bridge -v"""

import json
import os
import tempfile
import types
import unittest
from unittest import mock

import config
from adapter import rf2_data
from lap_tracking import ConsumptionTracker
from pyLMUSharedMemory import lmu_data


class ConsumptionTrackerTest(unittest.TestCase):
    def setUp(self):
        self.t = ConsumptionTracker(log_func=lambda _msg: None)

    def test_first_sample_only_sets_baseline(self):
        self.t.update(current_lap=1, current_fuel=100.0, current_ve=100.0, in_pits=False)
        self.assertEqual(self.t.get_stats()["lastLapFuelConsumption"], 0)

    def test_lap_completion_records_fuel_and_ve(self):
        self.t.update(1, 100.0, 100.0, False)
        self.t.update(2, 96.0, 90.0, False)
        stats = self.t.get_stats()
        self.assertEqual(stats["lastLapFuelConsumption"], 4.0)
        self.assertEqual(stats["lastLapVEConsumption"], 10.0)

    def test_average_over_laps(self):
        for lap, fuel in [(1, 100.0), (2, 96.0), (3, 90.0)]:
            self.t.update(lap, fuel, 0.0, False)
        stats = self.t.get_stats()
        self.assertEqual(stats["lastLapFuelConsumption"], 6.0)
        self.assertEqual(stats["averageConsumptionFuel"], 5.0)

    def test_lap_in_pits_is_ignored(self):
        self.t.update(1, 100.0, 100.0, False)
        self.t.update(2, 96.0, 90.0, True)
        self.assertEqual(self.t.get_stats()["averageConsumptionFuel"], 0)

    def test_refuel_is_not_counted_as_consumption(self):
        self.t.update(1, 20.0, 100.0, False)
        self.t.update(2, 100.0, 100.0, False)  # fuel went up: refuel, not a negative consumption
        self.assertEqual(self.t.get_stats()["averageConsumptionFuel"], 0)

    def test_lap_counter_going_back_resets_baseline(self):
        self.t.update(5, 50.0, 50.0, False)
        self.t.update(1, 100.0, 100.0, False)  # new session
        self.t.update(2, 97.0, 95.0, False)
        self.assertEqual(self.t.get_stats()["lastLapFuelConsumption"], 3.0)


class AdapterNewLmuFieldsTest(unittest.TestCase):
    """New LMU shared-memory fields reach the payload dicts (game structs filled by hand)."""

    def test_vehicle_scoring_timing_fields(self):
        veh = lmu_data.LMUVehicleScoring()
        veh.mLastSector1, veh.mLastSector2 = 30.5, 70.25
        veh.mEstimatedLapTime = 210.0
        veh.mLapsBehindLeader, veh.mLapsBehindNext = 2, 1
        veh.mInGarageStall = True
        shmm = types.SimpleNamespace(rf2ScorVeh=lambda _i: veh)

        v = rf2_data.ScoringData(shmm).get_vehicle_scoring(0)

        self.assertEqual(v["sectors_last"], (30.5, 70.25))
        self.assertEqual(v["est_lap_time"], 210.0)
        self.assertEqual((v["laps_behind_leader"], v["laps_behind_next"]), (2, 1))
        self.assertEqual(v["in_garage_stall"], 1)

    def test_scheduled_stops_in_lmu_extra(self):
        veh = lmu_data.LMUVehicleTelemetry()
        veh.mScheduledStops = 3
        shmm = types.SimpleNamespace(rf2TeleVeh=lambda _i=None: veh)

        extra = rf2_data.TelemetryData(shmm).lmu_extra_telemetry(0)

        self.assertEqual(extra["scheduled_stops"], 3)


class ConfigTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.mkdtemp()
        cfg_dir = os.path.join(tmp, "LMU_Bridge")
        self.legacy = os.path.join(tmp, "legacy_config.json")
        patches = {
            "CONFIG_DIR": cfg_dir,
            "CONFIG_PATH": os.path.join(cfg_dir, "config.json"),
            "_LEGACY_CONFIG_PATH": self.legacy,
        }
        for name, value in patches.items():
            p = mock.patch.object(config, name, value)
            p.start()
            self.addCleanup(p.stop)

    def test_missing_config_is_empty(self):
        self.assertEqual(config.load_config(), {})

    def test_password_is_never_stored_in_clear(self):
        config.save_config("Team", "Me", "hunter2", True, "500x760")
        with open(config.CONFIG_PATH, encoding="utf-8") as f:
            raw = f.read()
        self.assertNotIn("hunter2", raw)
        self.assertEqual(config.load_saved_password(config.load_config()), "hunter2")

    def test_unticking_save_password_removes_it(self):
        config.save_config("Team", "Me", "hunter2", True)
        config.save_config("Team", "Me", "hunter2", False)
        self.assertNotIn("password_enc", config.load_config())

    def test_legacy_plaintext_config_is_moved_and_readable(self):
        with open(self.legacy, "w", encoding="utf-8") as f:
            json.dump({"lineup_id": "Team", "password": "old"}, f)
        cfg = config.load_config()
        self.assertFalse(os.path.exists(self.legacy))
        self.assertEqual(config.load_saved_password(cfg), "old")

    def test_corrupt_config_is_ignored(self):
        os.makedirs(config.CONFIG_DIR, exist_ok=True)
        with open(config.CONFIG_PATH, "w", encoding="utf-8") as f:
            f.write("{not json")
        with self.assertLogs(level="ERROR"):
            self.assertEqual(config.load_config(), {})


if __name__ == "__main__":
    unittest.main()
