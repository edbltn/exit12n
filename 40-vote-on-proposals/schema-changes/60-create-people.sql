-- The name each browser goes by (step 40's router 48): keyed by the device hash, with the counting hash its votes
-- carry, and the Auth0 subject when the person signed in with City Edit.
CREATE TABLE IF NOT EXISTS people (
  device_id TEXT PRIMARY KEY, counting_id TEXT NOT NULL, name TEXT NOT NULL, subject TEXT, updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS people_by_counting ON people (counting_id);
