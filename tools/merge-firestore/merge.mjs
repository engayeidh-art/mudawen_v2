// One-off merge of two Firestore databases in the same Firebase project.
// Default direction: (default) [free-tier, capped] -> ai-studio-… [billed, used by the live app].
//
// Copies every document (and every subcollection) from SOURCE into TARGET.
// A document that already exists in TARGET is NEVER overwritten: it is skipped
// and listed in the conflict report, so nothing saved in either database is lost.
//
// Default is a DRY RUN (reads only). Add --apply to actually write.
//
//   node merge.mjs                       # dry run, prints counts + conflicts
//   node merge.mjs --apply               # copy missing docs into TARGET
//   node merge.mjs --apply --skip plans  # leave whole top-level collections out
//
// Options: --project mudawen-f8185 --from <db id> --to "(default)"
// Auth: run in Google Cloud Shell (already signed in) or after
//       `gcloud auth application-default login` on a PC.

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { writeFileSync } from 'node:fs';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};
const PROJECT = arg('project', 'mudawen-f8185');
// (default) is the project's FREE-TIER database (hard cap 50k reads/day even with billing);
// the live app uses the billed ai-studio database, so old data is copied INTO it.
const FROM = arg('from', '(default)');
const TO = arg('to', 'ai-studio-0c0dae57-1534-45e8-a81d-824e4b201f87');
const APPLY = process.argv.includes('--apply');
const FAST = process.argv.includes('--fast'); // no reads on TARGET: create() refuses existing docs
const SKIP = new Set((arg('skip', '') || '').split(',').filter(Boolean)); // e.g. --skip plans

const app = initializeApp({ credential: applicationDefault(), projectId: PROJECT });
const src = getFirestore(app, FROM);
const dst = getFirestore(app, TO);

// Users who exist in BOTH databases with a different active workspace got a fresh
// workspace in SOURCE. Their SOURCE workspace content is moved into their TARGET
// workspace (the one the app shows them), and every workspaceId value is rewritten.
const NEW_TAG = arg('tag', ''); // optional prefix for moved report titles, e.g. --tag 'قديم - '
const movedReports = [];
const REMAP = new Map(); // source workspace id -> target workspace id
const SKIP_SUBCOLS = new Set(['members', 'creditLedger']); // stay with the old workspace
async function buildRemap() {
  for (const u of (await src.collection('users').get()).docs) {
    const t = await dst.doc(u.ref.path).get();
    if (!t.exists) continue;
    const from = u.get('activeWorkspaceId'), to = t.get('activeWorkspaceId');
    if (!from || !to || from === to) continue;
    const ws = await src.doc(`workspaces/${from}`).get();
    const members = ws.get('memberIds') || [];
    if (!ws.exists || members.length !== 1 || members[0] !== u.id) {
      console.log(`!! ${u.id}: ${from} is shared or missing, NOT remapped`);
      continue;
    }
    REMAP.set(from, to);
    console.log(`remap user ${u.id}: workspace ${from} -> ${to}`);
  }
}
const isPlain = (v) => v && typeof v === 'object' && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype);
function remapValue(v) {
  if (typeof v === 'string') return REMAP.get(v) ?? v;
  if (Array.isArray(v)) return v.map(remapValue);
  if (isPlain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remapValue(x)]));
  return v; // Timestamp, GeoPoint, refs, bytes stay as they are
}
function remapPath(path) {
  const m = path.match(/^workspaces\/([^/]+)(\/.*)?$/);
  if (!m || !REMAP.has(m[1])) return path;
  return `workspaces/${REMAP.get(m[1])}${m[2] || ''}`;
}

const stats = { scanned: 0, missing: 0, copied: 0, identical: 0, conflicts: 0, remapped: 0 };
const conflicts = [];
const perTop = {};
let writer = null;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function walkCollection(colRef, top) {
  // page through big collections (photos live in Firestore)
  let last = null;
  for (;;) {
    let q = colRef.orderBy('__name__').limit(200);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    for (const d of snap.docs) await handleDoc(d, top);
    last = snap.docs[snap.docs.length - 1];
  }
}

async function handleDoc(srcDoc, top) {
  stats.scanned++;
  perTop[top] ??= { scanned: 0, missing: 0, conflicts: 0 };
  perTop[top].scanned++;
  const srcPath = srcDoc.ref.path;
  const m = srcPath.match(/^workspaces\/([^/]+)(?:\/([^/]+))?/);
  if (m && REMAP.has(m[1])) {
    if (!m[2]) { // the fresh workspace doc itself: not copied, only its content
      for (const sub of await srcDoc.ref.listCollections()) if (!SKIP_SUBCOLS.has(sub.id)) await walkCollection(sub, top);
      return;
    }
  }
  const path = remapPath(srcPath);
  if (path !== srcPath) stats.remapped++;
  const data = REMAP.size ? remapValue(srcDoc.data()) : srcDoc.data();
  // Moved reports get a «جديد» tag in their title so the inspector spots them
  // (client-facing publicReports keep their title).
  if (NEW_TAG && path !== srcPath && /^workspaces\/[^/]+\/reports\/[^/]+$/.test(path) && typeof data.title === 'string' && !data.title.startsWith(NEW_TAG)) {
    data.title = NEW_TAG + data.title;
    movedReports.push(`${path}  ←  ${data.title}`);
  }
  const dstRef = dst.doc(path);
  if (FAST) {
    stats.missing++;
    perTop[top].missing++;
    if (APPLY) { writer.create(dstRef, data); stats.copied++; }
    for (const sub of await srcDoc.ref.listCollections()) await walkCollection(sub, top);
    return;
  }
  const dstSnap = await dstRef.get();
  if (!dstSnap.exists) {
    stats.missing++;
    perTop[top].missing++;
    if (APPLY) {
      writer.create(dstRef, data); // create() fails if it appeared meanwhile: never overwrites
      stats.copied++;
    }
  } else if (same(dstSnap.data(), data)) {
    stats.identical++;
  } else {
    stats.conflicts++;
    perTop[top].conflicts++;
    conflicts.push(path);
  }
  for (const sub of await srcDoc.ref.listCollections()) await walkCollection(sub, top);
}

console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}  project=${PROJECT}  from=${FROM}  to=${TO}`);
await buildRemap();
if (APPLY) {
  writer = dst.bulkWriter();
  writer.onWriteError((e) => {
    if (e.code === 6) { stats.copied--; stats.alreadyThere = (stats.alreadyThere || 0) + 1; return false; } // ALREADY_EXISTS: left untouched
    console.error('write failed:', e.documentRef.path, e.message);
    return false;
  });
}
for (const col of await src.listCollections()) {
  if (SKIP.has(col.id)) { console.log(`skip ${col.id}`); continue; }
  console.log(`… ${col.id}`);
  await walkCollection(col, col.id);
}
if (writer) await writer.close();

console.table(perTop);
if (movedReports.length) console.log(`Reports moved into the old workspace (${movedReports.length}):\n  ` + movedReports.join('\n  '));
console.log(stats);
const file = `conflicts-${Date.now()}.txt`;
writeFileSync(file, conflicts.join('\n') + '\n');
console.log(`Docs that exist in both with different content (NOT touched): ${conflicts.length} → ${file}`);
if (!APPLY) console.log('Nothing was written. Re-run with --apply to copy the missing docs.');
