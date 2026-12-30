-- «ربط الذكاء الاصطناعي»: an engineer's own AI assistant connected to his account (worker/aiAuth.js, worker/aiMcp.ts).
-- Only new tables: nothing in docs changes. Codes and tokens are kept as SHA-256 hashes.
CREATE TABLE IF NOT EXISTS ai_codes (
  hash TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  can_write INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_connections (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  can_write INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS ai_connections_uid ON ai_connections(uid);
CREATE TABLE IF NOT EXISTS ai_tokens (
  hash TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS ai_tokens_connection ON ai_tokens(connection_id);
-- One row per change the assistant made, with what was there before, so the engineer can take it back.
-- `ok` is NULL when the notes changed in the meantime: the insert fails and the whole batch is rolled back.
CREATE TABLE IF NOT EXISTS ai_changes (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  client_name TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  report_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  entries TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  undone_at INTEGER,
  ok INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_changes_uid ON ai_changes(uid, created_at);
CREATE INDEX IF NOT EXISTS ai_changes_report ON ai_changes(report_id);
