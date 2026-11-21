-- Keep identity ids unchanged. One portable migration for SQLite >=3.25 and Postgres.
CREATE TABLE users (id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT UNIQUE, placements INTEGER NOT NULL DEFAULT 0, created_at BIGINT NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), created_at BIGINT NOT NULL, last_seen BIGINT NOT NULL, revoked_at BIGINT);
CREATE TABLE sign_in_codes (code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), rotate INTEGER NOT NULL, expires_at BIGINT NOT NULL, used_at BIGINT);
CREATE TABLE placements (user_id TEXT NOT NULL REFERENCES users(id), submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, phase INTEGER NOT NULL, how TEXT NOT NULL, at BIGINT NOT NULL, prev_dir INTEGER, instead_from TEXT, PRIMARY KEY (user_id, submission_id));
CREATE TABLE joints (id TEXT PRIMARY KEY, members TEXT NOT NULL, created_at BIGINT NOT NULL);
CREATE TABLE joint_votes (joint_id TEXT NOT NULL REFERENCES joints(id), user_id TEXT NOT NULL REFERENCES users(id), submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, phase INTEGER NOT NULL, cast_at BIGINT NOT NULL, PRIMARY KEY (joint_id, user_id, submission_id));
ALTER TABLE submissions ADD COLUMN phase INTEGER;
ALTER TABLE votes ADD COLUMN phase INTEGER;
INSERT INTO users (id, kind, placements, created_at)
SELECT id, 'anon', 0, MIN(at) FROM (
 SELECT author_id AS id, created_at AS at FROM submissions
 UNION ALL SELECT device_id AS id, cast_at AS at FROM votes
 UNION ALL SELECT device_id AS id, updated_at AS at FROM people
) AS identities GROUP BY id;
INSERT INTO placements (user_id, submission_id, phase, how, at)
SELECT author_id, id, ROW_NUMBER() OVER (PARTITION BY author_id ORDER BY created_at, id), 'placed', created_at
FROM submissions WHERE type_id NOT IN ('remove-tree','remove-court','remove-playground','remove-plaza','remove-path','remove-road','remove-building');
UPDATE users SET placements = (SELECT COUNT(*) FROM placements WHERE user_id = users.id);
UPDATE submissions SET phase = COALESCE(
 (SELECT placements.phase FROM placements WHERE submission_id = submissions.id AND user_id = submissions.author_id),
 1 + (SELECT COUNT(*) FROM placements WHERE user_id = submissions.author_id AND at < submissions.created_at)
);
-- A vote's phase: one more than the placements its voter had made before it was cast. The + that came with a placement is
-- of that placement's own phase: before this change a proposal's created_at was the browser's clock and its author's +
-- carried the server's, a moment later (and the row's updated_at, until an edit), so the placement it came with must not
-- count as made before it. A + given again later (cast after the row's updated_at) does count it.
UPDATE votes SET phase = CASE WHEN cast_at IS NULL OR cast_at <= 0 THEN NULL ELSE
 1 + (SELECT COUNT(*) FROM placements WHERE user_id = votes.device_id AND at < votes.cast_at
      AND NOT (submission_id = votes.submission_id AND votes.cast_at <= (SELECT updated_at FROM submissions WHERE id = votes.submission_id))) END;
CREATE INDEX placements_by_submission ON placements (submission_id);
CREATE INDEX sessions_by_user ON sessions (user_id);
