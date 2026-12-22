ALTER TABLE users ADD COLUMN IF NOT EXISTS google_subject TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS users_google_subject ON users (google_subject);

CREATE TABLE IF NOT EXISTS google_sign_in_attempts (
  state TEXT PRIMARY KEY,
  browser_binding TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);
