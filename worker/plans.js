// مدوّن — what is on sale now, read from the `plans` documents the owner edits in the admin console.
import { accountPlan, readCatalog } from '../src/lib/planRules.ts';

export async function loadCatalog(db) {
  const res = await db.prepare("SELECT id, data FROM docs WHERE parent = '' AND col = 'plans'").all();
  return readCatalog(res.results.map((r) => ({ ...JSON.parse(r.data), id: r.id })));
}

/** The engineer's AI assistant comes with «محترف». */
export async function aiOpen(db, uid, now = Date.now()) {
  const catalog = await loadCatalog(db);
  if (!catalog.live) return true;
  const res = await db
    .prepare(
      `SELECT data FROM docs WHERE parent = '' AND col = 'workspaces'
       AND EXISTS (SELECT 1 FROM json_each(docs.data, '$.memberIds') m WHERE m.value = ?)`
    )
    .bind(uid)
    .all();
  return res.results.some((r) => accountPlan(JSON.parse(r.data), catalog, now).tier === 'pro');
}
