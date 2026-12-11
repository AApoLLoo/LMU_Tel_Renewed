CREATE TABLE users (
    id BIGSERIAL PRIMARY KEY,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    is_admin BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_ci ON users (lower(username));

CREATE TABLE teams (
    id TEXT PRIMARY KEY,
    car_category TEXT NOT NULL DEFAULT '',
    password_hash TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE team_members (
    team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('leader', 'member')),
    PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_members_user ON team_members (user_id);

CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    track TEXT NOT NULL DEFAULT '',
    started_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_team ON sessions (team_id, started_at DESC);

-- Live laps, from the active driver's bridge (lap_completed).
CREATE TABLE laps (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    lap INTEGER NOT NULL,
    driver TEXT NOT NULL,
    lap_time DOUBLE PRECISION,
    fuel_used DOUBLE PRECISION,
    ve_used DOUBLE PRECISION,
    invalidated BOOLEAN NOT NULL,
    pit_lap BOOLEAN NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (session_id, lap)
);

-- Analysis laps (POST /api/laps); samples are gzip'd JSON, cleared after the retention period.
CREATE TABLE lap_traces (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    lap INTEGER NOT NULL,
    uploaded_by BIGINT REFERENCES users (id) ON DELETE SET NULL,
    driver_name TEXT NOT NULL,
    lap_time DOUBLE PRECISION,
    invalidated BOOLEAN NOT NULL,
    avg_speed_kmh DOUBLE PRECISION NOT NULL,
    sample_count INTEGER NOT NULL,
    samples_gz BYTEA,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (session_id, lap)
);

CREATE TABLE strategies (
    team_id TEXT PRIMARY KEY REFERENCES teams (id) ON DELETE CASCADE,
    version BIGINT NOT NULL,
    plan JSONB NOT NULL,
    edited_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE chat_messages (
    id BIGSERIAL PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    author TEXT NOT NULL,
    text TEXT NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_team ON chat_messages (team_id, id DESC);
