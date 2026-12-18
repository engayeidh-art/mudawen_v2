-- مدوّن — Cloudflare D1 schema mirroring Firestore document paths 1-to-1.
CREATE TABLE IF NOT EXISTS docs (
  path TEXT PRIMARY KEY,
  parent TEXT NOT NULL,
  col TEXT NOT NULL,
  id TEXT NOT NULL,
  workspace_id TEXT,
  data TEXT NOT NULL,
  created_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS docs_parent_col ON docs(parent, col);
CREATE INDEX IF NOT EXISTS docs_ws ON docs(workspace_id);
CREATE INDEX IF NOT EXISTS docs_col ON docs(col);
