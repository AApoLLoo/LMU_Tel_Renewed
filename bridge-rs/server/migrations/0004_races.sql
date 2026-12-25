-- The team races this database went through, the last one being the current one. `last_index` is
-- the last entry of the race's journal applied before the next race began.
CREATE TABLE races (
    n INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    opened_at INTEGER NOT NULL,
    opened_by TEXT NOT NULL,
    ended_at INTEGER,
    last_index INTEGER
);

-- Where this copy is in the current race's journal. Written with each entry.
CREATE TABLE replica (
    one INTEGER PRIMARY KEY CHECK (one = 1),
    applied BLOB,
    applied_index INTEGER NOT NULL DEFAULT -1,
    applied_at INTEGER,
    membership BLOB
);
INSERT INTO replica (one) VALUES (1);
