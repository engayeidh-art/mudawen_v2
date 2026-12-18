// One-off merge of two Firestore databases in the same Firebase project.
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
const FROM = arg('from', 'ai-studio-0c0dae57-1534-45e8-a81d-824e4b201f87');
const TO = arg('to', '(default)');
const APPLY = process.argv.includes('--apply');
const SKIP = new Set((arg('skip', '') || '').split(',').filter(Boolean)); // e.g. --skip plans

const app = initializeApp({ credential: applicationDefault(), projectId: PROJECT });
const src = getFirestore(app, FROM);
const dst = getFirestore(app, TO);

const stats = { scanned: 0, missing: 0, copied: 0, identical: 0, conflicts: 0 };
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
  const path = srcDoc.ref.path;
  const dstRef = dst.doc(path);
  const dstSnap = await dstRef.get();
  if (!dstSnap.exists) {
    stats.missing++;
    perTop[top].missing++;
    if (APPLY) {
      writer.create(dstRef, srcDoc.data()); // create() fails if it appeared meanwhile: never overwrites
      stats.copied++;
    }
  } else if (same(dstSnap.data(), srcDoc.data())) {
    stats.identical++;
  } else {
    stats.conflicts++;
    perTop[top].conflicts++;
    conflicts.push(path);
  }
  for (const sub of await srcDoc.ref.listCollections()) await walkCollection(sub, top);
}

console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}  project=${PROJECT}  from=${FROM}  to=${TO}`);
if (APPLY) {
  writer = dst.bulkWriter();
  writer.onWriteError((e) => {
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
console.log(stats);
const file = `conflicts-${Date.now()}.txt`;
writeFileSync(file, conflicts.join('\n') + '\n');
console.log(`Docs that exist in both with different content (NOT touched): ${conflicts.length} → ${file}`);
if (!APPLY) console.log('Nothing was written. Re-run with --apply to copy the missing docs.');
