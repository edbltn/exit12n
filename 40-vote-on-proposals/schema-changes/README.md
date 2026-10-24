Change the votes database one step at a time, so a database made by any earlier version (Eric's local SQLite, or the Postgres the workshop runs on) can be brought up to date without losing a row.

Each file is one change, applied once and in order by `45-keep-the-votes.py`, which records it in a `schema_changes` table. The SQL is written to run unchanged on SQLite and Postgres (times are BIGINT epoch milliseconds, since Postgres's INTEGER is 32-bit). A database from before this table (made by the old `CREATE TABLE IF NOT EXISTS` schema) is recognised by its tables and columns, and the changes it already has are recorded as "found in place" rather than run again.

## How it works

### 10-create-submissions-and-votes
The drawings and the votes on them, one vote per device per drawing.

### 20-add-a-note
The author's note on each drawing.

### 30-create-hotspot-descriptions
Step 60's Tales room per hotspot: the open turn's signed link and prompt, and the description once it closes.

### 40-add-rotation-and-a-name
A placed shape's turn (degrees clockwise from north) and the name a "create your own" proposal is given.

## Files

- `10-create-submissions-and-votes.sql`: Create the submissions and votes tables.
- `20-add-a-note.sql`: Add the author's note to each submission.
- `30-create-hotspot-descriptions.sql`: Create the table of Tales descriptions per hotspot.
- `40-add-rotation-and-a-name.sql`: Add a placed shape's turn and a create-your-own proposal's name to each submission.
