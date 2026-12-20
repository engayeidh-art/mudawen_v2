-- Copies of documents rescued from a phone's old offline storage (Firestore cache).
-- Kept apart from docs: an admin reviews them and moves them in.
CREATE TABLE IF NOT EXISTS rescue (
  uid TEXT NOT NULL,
  path TEXT NOT NULL,
  data TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  PRIMARY KEY (uid, path)
);
