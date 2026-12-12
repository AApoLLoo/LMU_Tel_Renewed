-- Lap split times (S1, S2, S3) from the game; NULL for laps recorded before this version.
ALTER TABLE laps ADD COLUMN sector1 double precision, ADD COLUMN sector2 double precision, ADD COLUMN sector3 double precision;
