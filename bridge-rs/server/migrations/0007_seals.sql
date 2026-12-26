-- The plan of a race once its team has sealed it: it no longer changes, and the other garages read it only once opened.
CREATE TABLE seals (
    session_id TEXT PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
    sealed_at INTEGER NOT NULL,
    lap INTEGER NOT NULL,
    plan TEXT NOT NULL,
    opened_at INTEGER,
    -- The car's race is finished.
    over INTEGER NOT NULL DEFAULT 0,
    class_position INTEGER
);
