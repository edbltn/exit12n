-- What Clef answered for a create-your-own name, under a hashed key (v2:<kind>:<sha256>, see cache_key in 52-resolve-the-type.py), so a name costs one request ever.
CREATE TABLE IF NOT EXISTS resolved_types (
  label_key TEXT PRIMARY KEY, type_id TEXT NOT NULL, family_id TEXT NOT NULL, confidence DOUBLE PRECISION NOT NULL,
  route INTEGER NOT NULL, resolved_at BIGINT NOT NULL
);
