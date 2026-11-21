-- Keep undo distinct from removing a vote. The timing backfill runs in this same migration transaction.
ALTER TABLE placements ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE placements ADD COLUMN undo_dir INTEGER;
-- Preserve physical row order before updates change PostgreSQL ctid.
ALTER TABLE submissions ADD COLUMN turn_order BIGINT;
ALTER TABLE votes ADD COLUMN turn_order BIGINT;
ALTER TABLE joint_votes ADD COLUMN turn_order BIGINT;
