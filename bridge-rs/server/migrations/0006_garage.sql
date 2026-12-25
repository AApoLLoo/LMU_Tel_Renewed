-- What a team shows in the Paddock. NULL: the default of the place it is served from.
ALTER TABLE teams ADD COLUMN garage_name TEXT;
ALTER TABLE teams ADD COLUMN garage_level TEXT CHECK (garage_level IN ('closed', 'timing', 'open'));
