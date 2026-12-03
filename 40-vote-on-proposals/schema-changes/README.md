Change the votes database one step at a time, so a database made by any earlier version (Eric's local SQLite, or the Postgres the workshop runs on) can be brought up to date without losing a row.

Each file is one change, applied once and in order by `45-keep-the-votes.py`, which records it in a `schema_changes` table. The SQL is written to run unchanged on SQLite and Postgres (times are BIGINT epoch milliseconds, since Postgres's INTEGER is 32-bit). A database from before this table (made by the old `CREATE TABLE IF NOT EXISTS` schema) is recognised by its tables and columns, and the changes it already has are recorded as "found in place" rather than run again.

## How it works

### 10-create-submissions-and-votes
The drawings and the votes on them, one vote per device per drawing.

### 20-add-a-note
The author's note on each drawing.

### 30-create-hotspot-descriptions
The table of Tales descriptions per hotspot. Nothing reads or writes it since the hotspots were removed (11/21); it stays so every database has the same history and the table's rows are kept.

### 40-add-rotation-and-a-name
A placed shape's turn (degrees clockwise from north) and the name a "create your own" proposal is given.

### 60-create-people
The name each browser goes by, under its device hash, with the counting hash its votes carry and the Auth0 subject once it signed in.

### 70 Cache resolved types
What Clef answered for each create-your-own name, so a name costs one request ever.

### 80-remember-the-fork
The drawing a fork was made from, when someone changed another person's drawing and saved it as their own.

### 90-remember-what-is-there
The thing a change proposal is about, and where it stands today for a move.

### 95-add-a-length
A rectangle's length along its turned Y axis (its width the X extent): a square with one is a rectangle, a square without one is still a square.

### 97 Cache decisions
What the shared decision endpoint learned from the model, and what the model cost each day, so a question costs one request ever and the day's ceiling holds across instances.

### 98 Log the voice
What was said to the map and what the app did with it, one row a line, for 90 days; no audio, no address, no position.


### 99 Know the users and their turns

`99-know-the-users-and-their-turns.sql` adds anonymous/account users, hashed bearer sessions, one-time sign-in codes, lifetime placement phases, joints and conditional votes. Existing identity ids and people rows stay unchanged. Author placements are ordered by creation time then id, including hidden drawings and forks; removals do not advance the counter. Votes use the voter's placements strictly before their cast time; an undated legacy vote has null phase. The migration runs unchanged on SQLite and Postgres under the loader's schema lock. A take keeps its source id in `placements.instead_from` (the coding-shepherd-approved contract amendment) so a phase-sharing removal or a source edit cannot impersonate its undo. Version 99 exhausts the two-digit numbering scheme; a future migration needs a separately approved loader change.

Corrected 2026-11-20, before production ran it: the backfill gives the + that came with a placement that placement's own phase. In production a proposal's `created_at` is the browser's clock and its author's + carries the server's, a moment later, so counting "placements made before the vote" put 74 of 85 such votes one phase late on the real data, and almost no proposal had anyone for it at its own phase. A + cast no later than the row's `updated_at` is taken to have come with the placement. A database that ran the earlier text (staging, test rows only) is not rerun; staging's copy of production is re-derived by `70-deploy-the-prototype/65-copy-production-to-staging.sh`.


### 100 Keep the email and what admins remove

`100-keep-the-email-and-what-admins-remove.sql` adds `users.email` and the table `admin_removals` (one row per removed proposal: the copy of its rows, who removed it, when, and when it was restored). It also adds `sign_in_codes.device`, the browser a sign-in code was made for. It is the first change past 99: the loader reads the number before the first dash, of any length, and applies in number order.

### 102 Seed the city proposals

`102-seed-the-city-proposals.sql` adds `system_seeds`: one row per city proposal (`submission_id` primary key, `voter_id`, the official `source` URL, `created_at`), deleted with its proposal. The city's one + on each of its proposals lives here, not in `votes`, `users` or `placements`, so it is never a person: `45-keep-the-votes.py` merges it into a proposal's `votes` as voter `system:ville-de-montreal`, `dir` 1, `phase` 0, with `systemSeed: {source}`, and leaves it out of who has voted (`othersVoted`) and of a person's vote totals. `44-seed-city-proposals.py` fills it at start; no earlier row changes.

## Files

- `10-create-submissions-and-votes.sql`: Create the submissions and votes tables.
- `20-add-a-note.sql`: Add the author's note to each submission.
- `30-create-hotspot-descriptions.sql`: Create the table of Tales descriptions per hotspot (unused since 11/21; kept for the history).
- `40-add-rotation-and-a-name.sql`: Add a placed shape's turn and a create-your-own proposal's name to each submission.
- `60-create-people.sql`: Create the table of names per browser.
- `70-cache-resolved-types.sql`: Create the table of Clef's answers for create-your-own names, keyed by kind and normalised name.
- `80-remember-the-fork.sql`: Add the drawing a fork was made from to each submission.
- `90-remember-what-is-there.sql`: Add the existing thing and a move's from to each submission.
- `95-add-a-length.sql`: Add a rectangle's length (along its turned Y axis) to each submission.
- `97-cache-decisions.sql`: Create the decision endpoint's cache of model answers and its spend per UTC day.
- `98-log-the-voice.sql`: Create the voice log's table and its indexes by time, device and device name.
- `99-know-the-users-and-their-turns.sql`: Add users, hashed sessions and redeem codes, lifetime phases, placements, joints and conditional votes.
- `100-keep-the-email-and-what-admins-remove.sql`: Add a user's email (kept only for a verified Google sign-in) and the copies of what an admin removes, for restore. The loader reads change files by their number, of any length, in number order.
- `102-seed-the-city-proposals.sql`: Create the table of the city's one system + per city proposal, apart from people's votes.

- `103-issue-device-ids.sql`: Keep each device credential nonce and durable address issuance budgets; preserve all existing identity ids and votes.
- `104-pend-the-sign-in.sql`: Keep provider claims with a device-bound code until that browser redeems it; callbacks do not change identity, email or names.
