-- What brings each person to the place (the first visit's question, 2026-11-24): the groups they picked, as a JSON list
-- of the ids in what-brings-you.json ('[]' when they skipped: Didn't say), keyed by the device hash like people, with the
-- counting hash their votes carry.
CREATE TABLE IF NOT EXISTS people_groups (
  device_id TEXT PRIMARY KEY, counting_id TEXT NOT NULL, groups_json TEXT NOT NULL, updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS people_groups_by_counting ON people_groups (counting_id);
