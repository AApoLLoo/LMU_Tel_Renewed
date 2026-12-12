-- Tyre wear left at the end of each lap (1 = new) and time stopped in the pit box; NULL for older laps.
ALTER TABLE laps ADD COLUMN wear_fl double precision, ADD COLUMN wear_fr double precision, ADD COLUMN wear_rl double precision, ADD COLUMN wear_rr double precision, ADD COLUMN stationary_s double precision;
