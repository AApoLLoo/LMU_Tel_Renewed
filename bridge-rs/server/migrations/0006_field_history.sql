-- Every car's laps and pit stops in a session, read from the field the active bridge sends.
CREATE TABLE field_laps (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    vehicle_id INTEGER NOT NULL,
    vehicle TEXT NOT NULL,
    lap INTEGER NOT NULL,
    driver TEXT NOT NULL,
    class TEXT NOT NULL,
    lap_time DOUBLE PRECISION,
    pit BOOLEAN NOT NULL,
    PRIMARY KEY (session_id, vehicle_id, vehicle, lap)
);

-- pit_in_s / pit_out_s in session seconds; NULL for a stop only counted (made while no field came).
CREATE TABLE field_stops (
    id BIGSERIAL PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    vehicle_id INTEGER NOT NULL,
    vehicle TEXT NOT NULL,
    lap INTEGER NOT NULL,
    pit_in_s DOUBLE PRECISION,
    pit_out_s DOUBLE PRECISION
);
CREATE INDEX field_stops_session ON field_stops (session_id, id);
