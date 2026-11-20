-- Admin mode (2026-11-20). A signed-in user's email, kept only when Google says it is verified (47-sign-in-with-city-edit.py);
-- a copy of every proposal an admin removes, with its votes, so that undo can put it back whole (44-remove-as-admin.py);
-- and the browser a sign-in code was made for, so that nobody else can redeem it (a session can now be an admin's).
ALTER TABLE users ADD COLUMN email TEXT;
CREATE TABLE admin_removals (submission_id TEXT PRIMARY KEY, snapshot TEXT NOT NULL, removed_by TEXT NOT NULL, removed_at BIGINT NOT NULL, restored_at BIGINT);
ALTER TABLE sign_in_codes ADD COLUMN device TEXT;
