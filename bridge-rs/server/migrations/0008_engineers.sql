-- Who, from another garage, helps with the strategy until the end of a stint. One at a time.
CREATE TABLE engineers (
    team_id TEXT PRIMARY KEY REFERENCES teams (id) ON DELETE CASCADE,
    -- The identity of their PC, proven by its link.
    pc TEXT NOT NULL,
    name TEXT NOT NULL,
    -- The car is on the track since then: the next pit exit is the end.
    on_track INTEGER NOT NULL
);
