// مدوّن — an engineer deletes his own account from inside the app (privacy page §3, App Store rule 5.1.1).
//
// Everything that is his goes: his workspace with its reports, clients and own notes library, the clients' report
// links, photos and voice notes on R2, connected AI assistants, his ratings, his public page with its names, and his profile. Bank-transfer requests stay,
// because they are the record of money that was paid, and so do the `trialClaims` fingerprints, so that the
// free month is not given twice. His sign-in itself is removed by the app right after.

/** The engineer must have signed in again just before: a stolen session can't delete an account. */
const FRESH_SIGN_IN_S = 10 * 60;
const SEG_RE = /^[A-Za-z0-9_-]{1,128}$/;

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

/** path = prefix, or anything below it ('0' comes right after '/'). */
const deleteTree = (db, path) =>
  db.prepare('DELETE FROM docs WHERE path = ? OR (path >= ? AND path < ?)').bind(path, path + '/', path + '0');

async function deleteMedia(bucket, prefix) {
  for (;;) {
    const page = await bucket.list({ prefix, limit: 1000 });
    if (page.objects.length) await bucket.delete(page.objects.map((o) => o.key));
    if (!page.truncated || !page.objects.length) return;
  }
}

async function hasTable(db, name) {
  return Boolean(await db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").bind(name).first());
}

/** `auth`: { uid, emailVerified, authTime } from the checked ID token. */
export async function handleAccountDelete(body, auth, isAdmin, env) {
  if (!auth) return json(401, { ok: false, error: 'sign_in' });
  if (body?.confirm !== 'delete') return json(400, { ok: false, error: 'not_confirmed' });
  if (!auth.authTime || Date.now() / 1000 - auth.authTime > FRESH_SIGN_IN_S) {
    return json(403, { ok: false, error: 'sign_in_again' });
  }
  if (isAdmin) return json(409, { ok: false, error: 'platform_admin' });

  const { uid } = auth;
  const db = env.DB;
  const res = await db
    .prepare(
      `SELECT id, data, created_at FROM docs WHERE parent = '' AND col = 'workspaces'
       AND (json_extract(data, '$.ownerId') = ?1 OR EXISTS (SELECT 1 FROM json_each(docs.data, '$.memberIds') m WHERE m.value = ?1))`
    )
    .bind(uid)
    .all();
  const all = res.results.map((r) => ({ id: r.id, data: JSON.parse(r.data) }));
  const own = all.filter((w) => w.data.ownerId === uid);
  // Someone else works in it: deleting it would take their reports too
  if (own.some((w) => (w.data.memberIds || []).some((m) => m !== uid))) {
    return json(409, { ok: false, error: 'has_members' });
  }

  const now = Date.now();
  const stmts = [];
  for (const w of own) {
    if (!SEG_RE.test(w.id)) continue;
    // The clients' links of this workspace, whatever state their report is in
    for (const col of ['publicReports', 'publicVerifications']) {
      const pub = await db
        .prepare(`SELECT path FROM docs WHERE parent = '' AND col = ? AND json_extract(data, '$.workspaceId') = ?`)
        .bind(col, w.id)
        .all();
      for (const p of pub.results) stmts.push(deleteTree(db, p.path));
    }
    stmts.push(deleteTree(db, `workspaces/${w.id}`));
  }
  for (const w of all.filter((x) => x.data.ownerId !== uid)) {
    const data = { ...w.data, memberIds: (w.data.memberIds || []).filter((m) => m !== uid), updatedAt: now };
    if (data.memberRoles) {
      data.memberRoles = { ...data.memberRoles };
      delete data.memberRoles[uid];
    }
    stmts.push(db.prepare('UPDATE docs SET data = ?, updated_at = ? WHERE path = ?').bind(JSON.stringify(data), now, `workspaces/${w.id}`));
  }
  stmts.push(
    db.prepare(`DELETE FROM docs WHERE parent = '' AND col = 'profileChangeRequests' AND json_extract(data, '$.userId') = ?`).bind(uid)
  );
  stmts.push(db.prepare(`DELETE FROM docs WHERE parent = '' AND col = 'feedback' AND json_extract(data, '$.userId') = ?`).bind(uid));
  // His page itself is under users/<uid>; these are the names its links use (worker/engineerPage.js)
  stmts.push(db.prepare(`DELETE FROM docs WHERE parent = '' AND col = 'engineerSlugs' AND json_extract(data, '$.uid') = ?`).bind(uid));
  if (await hasTable(db, 'rescue')) stmts.push(db.prepare('DELETE FROM rescue WHERE uid = ?').bind(uid));
  if (await hasTable(db, 'ai_connections')) {
    stmts.push(
      db.prepare('DELETE FROM ai_tokens WHERE connection_id IN (SELECT id FROM ai_connections WHERE uid = ?)').bind(uid),
      db.prepare('DELETE FROM ai_connections WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM ai_codes WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM ai_changes WHERE uid = ?').bind(uid)
    );
  }
  stmts.push(deleteTree(db, `users/${uid}`));

  // Photos first: if that stops half way the account is still there and deleting it again finishes the job
  if (env.MEDIA) for (const w of own) if (SEG_RE.test(w.id)) await deleteMedia(env.MEDIA, `ws/${w.id}/`);
  await db.batch(stmts);
  return json(200, { ok: true });
}
