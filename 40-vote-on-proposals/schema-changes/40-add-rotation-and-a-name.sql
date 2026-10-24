-- A placed shape's turn (degrees clockwise from north) and the name a "create your own" proposal is given.
ALTER TABLE submissions ADD COLUMN rotation_deg DOUBLE PRECISION;
ALTER TABLE submissions ADD COLUMN label TEXT;
