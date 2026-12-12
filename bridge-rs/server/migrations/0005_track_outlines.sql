-- Each circuit's outline per team, from its fastest valid lap: the map shows it before anyone drives.
-- Kept after the lap samples are cleared by retention.
CREATE TABLE track_outlines (
    team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    track TEXT NOT NULL,
    lap_time DOUBLE PRECISION NOT NULL,
    points JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, track)
);
