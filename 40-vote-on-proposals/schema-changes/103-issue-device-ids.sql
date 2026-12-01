-- Device credentials and their issuance budgets survive restarts and apply across instances.
CREATE TABLE device_ids (device_id TEXT PRIMARY KEY, nonce TEXT NOT NULL, issued_at BIGINT NOT NULL);
CREATE TABLE device_issue_budgets (address TEXT NOT NULL, window_id BIGINT NOT NULL, issues INTEGER NOT NULL, PRIMARY KEY(address, window_id));
