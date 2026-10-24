-- Step 60's Tales room per hotspot: the open turn's signed link and prompt, and the description once it closes.
CREATE TABLE IF NOT EXISTS hotspot_descriptions (
  hotspot_id TEXT PRIMARY KEY, turn INTEGER NOT NULL, room_url TEXT NOT NULL, prompt TEXT NOT NULL,
  name TEXT NOT NULL, description TEXT, opened_at BIGINT NOT NULL, closed_at BIGINT
);
