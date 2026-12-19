-- One counter per collection path, bumped on every insert/update/delete in docs.
-- Clients poll these counters (one small request) and only re-read collections that changed.
CREATE TABLE IF NOT EXISTS coll_versions (key TEXT PRIMARY KEY, v INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS docs_ver_ins AFTER INSERT ON docs BEGIN
  INSERT INTO coll_versions (key, v) VALUES (CASE WHEN NEW.parent = '' THEN NEW.col ELSE NEW.parent || '/' || NEW.col END, 1)
  ON CONFLICT(key) DO UPDATE SET v = v + 1;
END;
CREATE TRIGGER IF NOT EXISTS docs_ver_upd AFTER UPDATE ON docs BEGIN
  INSERT INTO coll_versions (key, v) VALUES (CASE WHEN NEW.parent = '' THEN NEW.col ELSE NEW.parent || '/' || NEW.col END, 1)
  ON CONFLICT(key) DO UPDATE SET v = v + 1;
END;
CREATE TRIGGER IF NOT EXISTS docs_ver_del AFTER DELETE ON docs BEGIN
  INSERT INTO coll_versions (key, v) VALUES (CASE WHEN OLD.parent = '' THEN OLD.col ELSE OLD.parent || '/' || OLD.col END, 1)
  ON CONFLICT(key) DO UPDATE SET v = v + 1;
END;
