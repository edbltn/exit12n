-- Provider claims are pending until the originating browser redeems its code.
CREATE TABLE sign_in_claims (
  code_hash TEXT PRIMARY KEY REFERENCES sign_in_codes(code_hash) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  counting_id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT
);
