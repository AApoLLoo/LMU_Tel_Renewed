-- When each lap of each car ended, on the session's clock: many have no time of their own, the game deleted it.
ALTER TABLE field_laps ADD COLUMN end_s REAL;

-- The full-course yellows, on the session's clock; without an end while one runs.
CREATE TABLE cautions (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    from_s REAL NOT NULL,
    to_s REAL,
    PRIMARY KEY (session_id, from_s)
);

-- How a race ended for the space's own car.
CREATE TABLE results (
    session_id TEXT PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
    ended_at INTEGER NOT NULL,
    -- LMU's: 1 finished, 2 retired, 3 disqualified; 0 when the session ended first.
    finish_status INTEGER NOT NULL,
    position INTEGER,
    class_position INTEGER,
    cars INTEGER NOT NULL,
    class_cars INTEGER NOT NULL,
    laps INTEGER,
    vehicle_id INTEGER NOT NULL,
    vehicle TEXT NOT NULL,
    class TEXT NOT NULL,
    -- The strategy as it was then.
    plan TEXT NOT NULL
);
