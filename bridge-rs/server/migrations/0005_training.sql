-- What the driver sets out to try: the next run out of the pits takes the active one.
CREATE TABLE tests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    goal TEXT NOT NULL,
    name TEXT NOT NULL,
    laps INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'todo'
);
CREATE INDEX tests_team ON tests (team_id, id);
CREATE UNIQUE INDEX tests_active ON tests (team_id) WHERE state = 'active';

-- Each run out of the pits, by the lap that leaves them. No vehicle: noted in a session recorded before runs were.
CREATE TABLE runs (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    first_lap INTEGER NOT NULL,
    vehicle TEXT NOT NULL DEFAULT '',
    class TEXT NOT NULL DEFAULT '',
    compound TEXT,
    fuel_l REAL,
    wetness REAL,
    setup TEXT NOT NULL DEFAULT '[]',
    left_s REAL,
    name TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    test_id INTEGER REFERENCES tests (id) ON DELETE SET NULL,
    PRIMARY KEY (session_id, first_lap)
);
