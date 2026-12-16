CREATE TABLE IF NOT EXISTS grants (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL,
  advisor TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  login TEXT NOT NULL,
  expires INTEGER NOT NULL
);

-- Password accounts are independent from GitHub grants. A password reset
-- rotates the credential ID, invalidating all sessions issued for the old ID.
CREATE TABLE IF NOT EXISTS lab_accounts (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL UNIQUE,
  advisor TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  CHECK ((advisor = '*') = (login = 'lab-admin'))
);
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
