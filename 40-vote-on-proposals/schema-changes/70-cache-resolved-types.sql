-- What Clef answered for a create-your-own name ("point:reading garden"), so a name costs one request ever.
CREATE TABLE IF NOT EXISTS resolved_types (
  label_key TEXT PRIMARY KEY, type_id TEXT NOT NULL, family_id TEXT NOT NULL, confidence DOUBLE PRECISION NOT NULL,
  route INTEGER NOT NULL, resolved_at BIGINT NOT NULL
);
