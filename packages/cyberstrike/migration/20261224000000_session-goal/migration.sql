CREATE TABLE IF NOT EXISTS session_goal (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  condition TEXT NOT NULL,
  status TEXT NOT NULL,
  turns INTEGER NOT NULL DEFAULT 0,
  max_turns INTEGER NOT NULL,
  no_progress INTEGER NOT NULL DEFAULT 0,
  last_reason TEXT,
  last_evaluated TEXT,
  time_started INTEGER NOT NULL,
  time_completed INTEGER,
  time_created INTEGER NOT NULL,
  time_updated INTEGER NOT NULL
);
