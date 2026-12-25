-- A team race has no passwords: a driver is known by the key of their PC.
ALTER TABLE users ADD COLUMN pc TEXT;
CREATE UNIQUE INDEX users_pc ON users (pc);
