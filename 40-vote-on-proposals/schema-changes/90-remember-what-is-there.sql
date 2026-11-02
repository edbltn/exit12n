-- A change to what's there: the thing a remove-<kind> or move-<kind> proposal is about ({kind, id, footprint} as JSON),
-- and, for a move, where the thing stands today ([x, y, z] as JSON).
ALTER TABLE submissions ADD COLUMN existing TEXT;
ALTER TABLE submissions ADD COLUMN moved_from TEXT;
