-- What was said to the map and what the app did with it, one row a line (54-keep-the-voice-log.py): no audio, no address, no position. Rows older than 90 days are deleted.
CREATE TABLE IF NOT EXISTS voice_log (
  id TEXT PRIMARY KEY, at BIGINT NOT NULL, client_at BIGINT, device TEXT NOT NULL, label TEXT, session TEXT NOT NULL, area TEXT NOT NULL,
  failed INTEGER NOT NULL, beyond_index INTEGER NOT NULL, heard TEXT NOT NULL, record TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_log_at ON voice_log (at);
CREATE INDEX IF NOT EXISTS voice_log_device ON voice_log (device, at);
CREATE INDEX IF NOT EXISTS voice_log_label ON voice_log (label, at);
