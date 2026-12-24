-- SQLite. Dates are milliseconds since 1970, JSON is text.
CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    is_admin BOOLEAN NOT NULL DEFAULT FALSE,
    created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);
CREATE UNIQUE INDEX users_username_ci ON users (lower(username));

-- A team is a group of drivers: the car class comes from the game.
CREATE TABLE teams (
    id TEXT NOT NULL PRIMARY KEY,
    password_hash TEXT,
    created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);

CREATE TABLE team_members (
    team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('leader', 'member')),
    PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_members_user ON team_members (user_id);

CREATE TABLE sessions (
    id TEXT NOT NULL PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    track TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL
);
CREATE INDEX sessions_team ON sessions (team_id, started_at DESC);

-- Live laps, from the active driver's bridge (lap_completed). NULL where an older bridge sent nothing.
CREATE TABLE laps (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    lap INTEGER NOT NULL,
    driver TEXT NOT NULL,
    lap_time REAL,
    fuel_used REAL,
    ve_used REAL,
    invalidated BOOLEAN NOT NULL,
    pit_lap BOOLEAN NOT NULL,
    recorded_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
    sector1 REAL,
    sector2 REAL,
    sector3 REAL,
    -- Tyre wear left at the end of the lap (1 = new).
    wear_fl REAL,
    wear_fr REAL,
    wear_rl REAL,
    wear_rr REAL,
    -- Time stopped in the pit box.
    stationary_s REAL,
    PRIMARY KEY (session_id, lap)
);

-- Analysis laps (POST /api/laps); samples are gzip'd JSON, cleared after the retention period.
CREATE TABLE lap_traces (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    lap INTEGER NOT NULL,
    uploaded_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
    driver_name TEXT NOT NULL,
    lap_time REAL,
    invalidated BOOLEAN NOT NULL,
    avg_speed_kmh REAL NOT NULL,
    sample_count INTEGER NOT NULL,
    received_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
    -- Last: a reader of the other columns never walks through it.
    -- shortcut: in the database, move to files when PCs copy each other's data.
    samples_gz BLOB,
    PRIMARY KEY (session_id, lap)
);

CREATE TABLE strategies (
    team_id TEXT NOT NULL PRIMARY KEY REFERENCES teams (id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    plan TEXT NOT NULL,
    edited_by TEXT,
    updated_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);

CREATE TABLE chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    author TEXT NOT NULL,
    text TEXT NOT NULL,
    at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);
CREATE INDEX chat_messages_team ON chat_messages (team_id, id DESC);

-- Each circuit's outline per team, from its fastest valid lap: the map shows it before anyone drives.
-- Kept after the lap samples are cleared by retention.
CREATE TABLE track_outlines (
    team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    track TEXT NOT NULL,
    lap_time REAL NOT NULL,
    points TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
    PRIMARY KEY (team_id, track)
);

-- Every car's laps and pit stops in a session, read from the field the active bridge sends.
CREATE TABLE field_laps (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    vehicle_id INTEGER NOT NULL,
    vehicle TEXT NOT NULL,
    lap INTEGER NOT NULL,
    driver TEXT NOT NULL,
    class TEXT NOT NULL,
    lap_time REAL,
    pit BOOLEAN NOT NULL,
    PRIMARY KEY (session_id, vehicle_id, vehicle, lap)
);

-- pit_in_s / pit_out_s in session seconds; NULL for a stop only counted (made while no field came).
CREATE TABLE field_stops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    vehicle_id INTEGER NOT NULL,
    vehicle TEXT NOT NULL,
    lap INTEGER NOT NULL,
    pit_in_s REAL,
    pit_out_s REAL
);
CREATE INDEX field_stops_session ON field_stops (session_id, id);
