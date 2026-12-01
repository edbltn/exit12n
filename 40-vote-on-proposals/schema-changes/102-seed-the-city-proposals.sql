-- The city's own support for its proposals: one row per city proposal, kept apart from people's votes, users and placements.
CREATE TABLE system_seeds (submission_id TEXT PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE, voter_id TEXT NOT NULL, source TEXT NOT NULL, created_at BIGINT NOT NULL)
