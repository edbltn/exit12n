-- What the shared decision endpoint (51-decide-cheaply.py) learned from the model, keyed by app, kind, normalised question, context and choices version, and what the model cost each UTC day (the daily ceiling).
CREATE TABLE IF NOT EXISTS decisions (
  decision_key TEXT PRIMARY KEY, app TEXT NOT NULL, answer TEXT, confidence DOUBLE PRECISION NOT NULL, decided_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS decision_spend (
  day TEXT PRIMARY KEY, usd DOUBLE PRECISION NOT NULL, calls INTEGER NOT NULL
);
