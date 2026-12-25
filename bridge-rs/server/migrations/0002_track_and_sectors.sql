-- The game's circuit: its pit lane, and where sectors 2 and 3 start (metres from the line).
ALTER TABLE track_outlines ADD COLUMN pit TEXT NOT NULL DEFAULT '[]';
ALTER TABLE track_outlines ADD COLUMN sector2_m REAL;
ALTER TABLE track_outlines ADD COLUMN sector3_m REAL;

-- Split sector times of every car's laps.
ALTER TABLE field_laps ADD COLUMN sector1 REAL;
ALTER TABLE field_laps ADD COLUMN sector2 REAL;
ALTER TABLE field_laps ADD COLUMN sector3 REAL;
