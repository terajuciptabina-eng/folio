-- Preserve the derivation cost for existing password hashes while allowing
-- new registrations to use a Worker-compatible PBKDF2 cost.
ALTER TABLE accounts ADD COLUMN password_iterations INTEGER NOT NULL DEFAULT 210000;
