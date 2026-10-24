-- The drawings and the votes on them. Times are epoch milliseconds (BIGINT: Postgres's INTEGER is 32-bit).
CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, type_id TEXT NOT NULL, width_m DOUBLE PRECISION NOT NULL,
  shape TEXT, color TEXT NOT NULL, coords TEXT NOT NULL, waypoints TEXT,
  author_id TEXT NOT NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS votes (
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL, ip_hash TEXT NOT NULL, dir INTEGER NOT NULL CHECK (dir IN (1, -1)),
  cast_at BIGINT NOT NULL, PRIMARY KEY (submission_id, device_id)
);
