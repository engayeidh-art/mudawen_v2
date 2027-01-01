// مدوّن — what the connected assistant may read and change in D1, and how each change is taken back.
//
// Every read and write starts from the engineer's id: only reports he created himself, in accounts he is still a
// member of. Writes go to drafts only, all or nothing, and only when nobody touched the notes in the meantime.

import { deepEqual } from './api.js';

/** A refusal in words the engineer (or his assistant) can act on. */
export class AiError extends Error {}

const KEEP_CHANGES_MS = 60 * 86400000;
const MAX_ENTRIES_BYTES = 1500000; // a D1 row holds 2 MB

export const CONFLICT = 'تغيّر التقرير أثناء العمل. اقرأ الملاحظات من جديد ثم أعد التعديل.';

const parse = (row) => ({ ...row, data: JSON.parse(row.data) });

/** Accounts the engineer is a member of now. */
export async function memberWorkspaces(db, uid) {
  const res = await db
    .prepare(
      `SELECT id, json_extract(data, '$.name') AS name FROM docs
       WHERE parent = '' AND col = 'workspaces' AND EXISTS (SELECT 1 FROM json_each(docs.data, '$.memberIds') m WHERE m.value = ?)`
    )
    .bind(uid)
    .all();
  return res.results;
}

export async function ownReports(db, uid) {
  const out = [];
  for (const w of await memberWorkspaces(db, uid)) {
    const res = await db
      .prepare(
        `SELECT path, id, workspace_id, data, updated_at FROM docs
         WHERE parent = ? AND col = 'reports' AND json_extract(data, '$.createdByUid') = ? AND json_extract(data, '$.trashedAt') IS NULL`
      )
      .bind('workspaces/' + w.id, uid)
      .all();
    out.push(...res.results.map(parse));
  }
  return out;
}

export async function ownReport(db, uid, reportId) {
  if (/^[A-Za-z0-9_-]{1,128}$/.test(reportId || '')) {
    for (const w of await memberWorkspaces(db, uid)) {
      const row = await db
        .prepare('SELECT path, id, workspace_id, data, updated_at FROM docs WHERE path = ?')
        .bind(`workspaces/${w.id}/reports/${reportId}`)
        .first();
      if (!row) continue;
      const r = parse(row);
      if (r.data.createdByUid === uid && !r.data.trashedAt) return r;
    }
  }
  throw new AiError('لا يوجد في حسابك تقرير بهذا المعرّف.');
}

export const isDraft = (r) => !r.creditConsumed && r.status !== 'published';

export async function reportNotes(db, reportPath) {
  const res = await db
    .prepare("SELECT path, id, data, updated_at FROM docs WHERE parent = ? AND col = 'defects'")
    .bind(reportPath)
    .all();
  return res.results.map(parse);
}

// ---- Changes ----

/**
 * One entry per document: { path, before, after } for changed fields (a missing field is listed in `added` /
 * `dropped`), { path, created } or { path, deleted } for whole documents.
 */
function fieldEntry(path, cur, patch) {
  const before = {};
  const added = [];
  for (const k of Object.keys(patch)) {
    if (cur[k] === undefined) added.push(k);
    else before[k] = cur[k];
  }
  return { path, before, added, after: patch };
}

const bare = (d) => {
  const { updatedAt: _u, ...rest } = d;
  return rest;
};

const isFailedGuard = (err) => /NOT NULL constraint failed: ai_changes\.ok|UNIQUE constraint failed: docs\.path/.test(String(err));

/** NULL (which the ok column refuses, undoing the whole batch) unless every document is as it was read and the report is still a draft. */
const GUARD = `CASE WHEN
  (SELECT COUNT(*) FROM json_each(?) e JOIN docs d ON d.path = e.key AND d.updated_at = e.value) = ?
  AND EXISTS (SELECT 1 FROM docs r WHERE r.path = ? AND COALESCE(json_extract(r.data, '$.creditConsumed'), 0) = 0
    AND COALESCE(json_extract(r.data, '$.status'), '') <> 'published' AND json_extract(r.data, '$.trashedAt') IS NULL)
  THEN 1 END`;

const guardArgs = (versions, reportPath) => [JSON.stringify(versions), Object.keys(versions).length, reportPath];

const put = (db, path, data, now) =>
  db.prepare('UPDATE docs SET data = ?, updated_at = ? WHERE path = ?').bind(JSON.stringify({ ...data, updatedAt: now }), now, path);

const add = (db, path, data, now) => {
  const seg = path.split('/');
  return db
    .prepare('INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(path, seg.slice(0, -2).join('/'), seg[seg.length - 2], seg[seg.length - 1], seg[1], JSON.stringify({ ...data, updatedAt: now }), data.createdAt || now, now);
};

const drop = (db, path) => db.prepare('DELETE FROM docs WHERE path = ?').bind(path);

/**
 * Writes one change as a single transaction together with the way back.
 * `rows` are the documents as they were read (path → row).
 */
export async function saveChange(db, who, report, rows, change, summary) {
  const now = change.now;
  const versions = {};
  const entries = [];
  const stmts = [];
  for (const { path, patch } of change.update) {
    const row = rows.get(path);
    versions[path] = row.updated_at;
    entries.push(fieldEntry(path, row.data, patch));
    stmts.push(put(db, path, { ...row.data, ...patch }, now));
  }
  for (const path of change.remove) {
    const row = rows.get(path);
    versions[path] = row.updated_at;
    entries.push({ path, deleted: row.data });
    stmts.push(drop(db, path));
  }
  for (const { path, data } of change.create) {
    entries.push({ path, created: { ...data, createdAt: now } });
    stmts.push(add(db, path, { ...data, createdAt: now }, now));
  }
  if (!stmts.length) return null;
  const text = JSON.stringify(entries);
  if (text.length > MAX_ENTRIES_BYTES) throw new AiError('التعديل كبير على دفعة واحدة. قسّمه إلى دفعات أصغر.');
  const id = 'aich_' + crypto.randomUUID();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO ai_changes (id, uid, client_name, workspace_id, report_id, summary, entries, created_at, ok)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${GUARD})`
        )
        .bind(id, who.uid, who.clientName, report.workspace_id, report.id, summary, text, now, ...guardArgs(versions, report.path)),
      ...stmts,
      db.prepare('DELETE FROM ai_changes WHERE uid = ? AND created_at < ?').bind(who.uid, now - KEEP_CHANGES_MS),
    ]);
  } catch (err) {
    if (isFailedGuard(err)) throw new AiError(CONFLICT);
    throw err;
  }
  return id;
}

/** Moments the assistant (or an undo of it) wrote to a report since then. */
export async function recentChangeTimes(db, reportId, since) {
  const res = await db
    .prepare('SELECT created_at, undone_at FROM ai_changes WHERE report_id = ? AND (created_at > ? OR undone_at > ?)')
    .bind(reportId, since, since)
    .all();
  return new Set(res.results.flatMap((c) => [c.created_at, c.undone_at]));
}

export async function listChanges(db, uid) {
  const res = await db
    .prepare(
      `SELECT c.id, c.client_name, c.report_id, c.summary, c.created_at, c.undone_at, json_extract(r.data, '$.title') AS title
       FROM ai_changes c JOIN docs r ON r.path = 'workspaces/' || c.workspace_id || '/reports/' || c.report_id
       WHERE c.uid = ? ORDER BY c.created_at DESC, c.rowid DESC LIMIT 60`
    )
    .bind(uid)
    .all();
  return res.results.map((c) => ({
    id: c.id,
    name: c.client_name,
    reportId: c.report_id,
    reportTitle: c.title || '',
    summary: c.summary,
    at: c.created_at,
    undone: Boolean(c.undone_at),
  }));
}

/** Puts back what one change replaced. Refused when any of it was edited again since. */
export async function undoChange(db, uid, id) {
  const row = await db.prepare('SELECT * FROM ai_changes WHERE id = ? AND uid = ?').bind(id, uid).first();
  if (!row) throw new AiError('هذا التعديل غير موجود.');
  if (row.undone_at) throw new AiError('سبق التراجع عن هذا التعديل.');
  const report = await ownReport(db, uid, row.report_id);
  if (!isDraft(report.data)) throw new AiError('صدر هذا التقرير، فلا يمكن التراجع عن تعديلاته من هنا.');
  const later = 'عُدّلت هذه الملاحظات بعد هذا التعديل، فلا يمكن التراجع عنه. تراجع عن الأحدث أولاً أو عدّلها بنفسك.';
  const now = Date.now();
  const versions = {};
  const stmts = [];
  for (const e of JSON.parse(row.entries)) {
    const cur = await db.prepare('SELECT data, updated_at FROM docs WHERE path = ?').bind(e.path).first();
    if (e.deleted) {
      if (cur) throw new AiError(later);
      stmts.push(add(db, e.path, e.deleted, now));
      continue;
    }
    if (!cur) throw new AiError(later);
    versions[e.path] = cur.updated_at;
    const data = JSON.parse(cur.data);
    if (e.created) {
      if (!deepEqual(bare(data), bare(e.created))) throw new AiError(later);
      stmts.push(drop(db, e.path));
      continue;
    }
    if (!Object.keys(e.after).every((k) => deepEqual(data[k], e.after[k]))) throw new AiError(later);
    const next = { ...data, ...e.before };
    for (const k of e.added) delete next[k];
    stmts.push(put(db, e.path, next, now));
  }
  try {
    await db.batch([
      db
        .prepare(`UPDATE ai_changes SET undone_at = ?, ok = CASE WHEN undone_at IS NULL THEN ${GUARD} END WHERE id = ?`)
        .bind(now, ...guardArgs(versions, report.path), id),
      ...stmts,
    ]);
  } catch (err) {
    if (isFailedGuard(err)) throw new AiError(CONFLICT);
    throw err;
  }
  return { summary: row.summary, reportId: row.report_id };
}

/** A report deleted for good takes the record of its changes with it. */
export async function forgetReportChanges(db, workspaceId, reportId) {
  try {
    await db.prepare('DELETE FROM ai_changes WHERE workspace_id = ? AND report_id = ?').bind(workspaceId, reportId).run();
  } catch {
    // the feature's tables are not there yet
  }
}
