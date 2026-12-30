// Read-only: for each path in the conflicts file, show which fields differ
// between the two databases, and for users, the workspaces they belong to in each.
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync, readdirSync } from 'node:fs';

const FROM = 'ai-studio-0c0dae57-1534-45e8-a81d-824e4b201f87';
const app = initializeApp({ credential: applicationDefault(), projectId: 'mudawen-f8185' });
const dbs = { 'الجديدة': getFirestore(app, FROM), 'الأصلية': getFirestore(app, '(default)') };
const file = process.argv[2] || readdirSync('.').filter((f) => f.startsWith('conflicts-')).sort().pop();
const show = (v) => {
  if (v && typeof v.toDate === 'function') return v.toDate().toISOString();
  const s = JSON.stringify(v);
  return s && s.length > 80 ? s.slice(0, 80) + '…' : s;
};
for (const path of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
  const [a, b] = await Promise.all(Object.values(dbs).map((d) => d.doc(path).get()));
  const A = a.data() || {}, B = b.data() || {};
  console.log(`\n=== ${path}`);
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
    if (JSON.stringify(A[k]) !== JSON.stringify(B[k])) console.log(`  ${k}:  الجديدة=${show(A[k])}  |  الأصلية=${show(B[k])}`);
  }
  if (path.startsWith('users/')) {
    const uid = path.split('/')[1];
    for (const [name, d] of Object.entries(dbs)) {
      const ws = await d.collection('workspaces').where('memberIds', 'array-contains', uid).get();
      const parts = [];
      for (const w of ws.docs) {
        const reps = await w.ref.collection('reports').count().get();
        parts.push(`${w.id} (${reps.data().count} تقرير)`);
      }
      console.log(`  مساحات العمل في ${name}: ${parts.join('، ') || 'لا شيء'}`);
    }
  }
}
