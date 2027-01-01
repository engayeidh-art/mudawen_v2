// «كيف كانت تجربتك؟»: who may write a rating, who may read it, on a throwaway local database (never the live one).
//   npm run test:feedback
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const out = mkdtempSync(join(tmpdir(), 'mudawen-feedback-'));
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
let mf, jwks, db;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(uid, verified = true) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ aud: 'mudawen-f8185', iss: 'https://securetoken.google.com/mudawen-f8185', sub: uid, email: `${uid}@example.com`, email_verified: verified, iat: now, exp: now + 3600 })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey, 'base64url')}`;
}
const post = async (path, body, token) => {
  const r = await mf.dispatchFetch('https://mudawen.test' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json()) };
};
async function put(path, data) {
  const s = path.split('/');
  await db
    .prepare('INSERT OR REPLACE INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at) VALUES (?,?,?,?,?,?,1,1)')
    .bind(path, s.slice(0, -2).join('/'), s.at(-2), s.at(-1), s[0] === 'workspaces' ? s[1] : null, JSON.stringify(data))
    .run();
}
const NOW = { __serverTimestamp: true };
const write = (path, data, token) => post('/api/db/write', { ops: [{ type: 'set', path, data }] }, token);
const rate = (more = {}, { by = 'eng', id } = {}) => {
  const data = { userId: 'eng', userName: 'م. سعد', workspaceId: 'ws1', reportId: 'issued', source: 'pdf', rating: 5, comment: '', createdAt: NOW, ...more };
  return write(`feedback/${id || `${data.userId}_${data.reportId}`}`, data, by && idToken(by));
};

before(async () => {
  execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', out], { stdio: 'pipe', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  jwks = createServer((_q, r) => r.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }] }))).listen(0, '127.0.0.1');
  await new Promise((r) => jwks.once('listening', r));
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: readFileSync(join(out, 'index.js'), 'utf8'), compatibilityDate: '2026-12-01',
    d1Databases: ['DB'], r2Buckets: ['MEDIA'],
    bindings: { FIREBASE_PROJECT_ID: 'mudawen-f8185', JWKS_URL: `http://127.0.0.1:${jwks.address().port}/` },
    serviceBindings: { ASSETS: () => new Response('') },
  }));
  db = await mf.getD1Database('DB');
  const sql = readFileSync('migrations/0001_init.sql', 'utf8').replace(/--.*$/gm, '');
  for (const s of sql.split(';')) if (s.trim()) await db.prepare(s.trim()).run();
  await put('users/eng', { fullName: 'م. سعد' });
  await put('users/other', { fullName: 'م. خالد' });
  await put('admins/boss', {});
  await put('workspaces/ws1', { ownerId: 'eng', memberIds: ['eng'] });
  await put('workspaces/ws1/reports/issued', { creditConsumed: true });
  await put('workspaces/ws1/reports/draft', { creditConsumed: false });
});
after(async () => {
  await mf?.dispose();
  jwks?.close();
  rmSync(out, { recursive: true, force: true });
});

test('an engineer rates his own issued report, and a later answer replaces it', async () => {
  assert.equal((await rate({ rating: 2, comment: 'بطيء' })).status, 200);
  assert.equal((await rate({ rating: 4, source: 'zip' })).status, 200);
  const list = await post('/api/db/query', { path: 'feedback' }, idToken('boss'));
  assert.deepEqual(list.docs.map((d) => [d.id, d.data.rating, d.data.userName]), [['eng_issued', 4, 'م. سعد']]);
  assert.equal(typeof list.docs[0].data.createdAt, 'number');
});

test('anything else is refused', async () => {
  for (const rating of [0, 6, 3.5, '5']) assert.equal((await rate({ rating })).status, 403, `rating ${rating}`);
  assert.equal((await rate({ comment: 'x'.repeat(501) })).status, 403);
  assert.equal((await rate({ extra: 1 })).status, 403);
  assert.equal((await rate({ source: 'x' })).status, 403);
  assert.equal((await rate({ createdAt: 5 })).status, 403);
  assert.equal((await rate({ userName: 'اسم آخر' })).status, 403);
  assert.equal((await rate({ reportId: 'draft' })).status, 403);
  assert.equal((await rate({ reportId: 'missing' })).status, 403);
  assert.equal((await rate({}, { id: 'eng_second' })).status, 403, 'one per report');
  assert.equal((await rate({}, { by: 'other' })).status, 403, 'in the name of someone else');
  assert.equal((await rate({ userId: 'other', userName: 'م. خالد' }, { by: 'other' })).status, 403, 'not his report');
  assert.equal((await rate({}, { by: null })).status, 401);
  assert.equal((await post('/api/db/write', { ops: [{ type: 'delete', path: 'feedback/eng_issued' }] }, idToken('eng'))).status, 403);
});

test('only admins read the ratings', async () => {
  for (const t of [idToken('eng'), undefined]) {
    assert.notEqual((await post('/api/db/query', { path: 'feedback' }, t)).status, 200);
    assert.notEqual((await post('/api/db/get', { path: 'feedback/eng_issued' }, t)).status, 200);
  }
});

test('the WhatsApp number: admins set it, signed-in engineers see it', async () => {
  const path = 'platformSettings/feedback';
  const data = { whatsapp: '966500000000', updatedAt: NOW };
  assert.equal((await write(path, data, idToken('eng'))).status, 403);
  assert.equal((await write(path, data, idToken('boss'))).status, 200);
  assert.equal((await post('/api/db/get', { path }, idToken('eng'))).data.whatsapp, '966500000000');
  assert.equal((await post('/api/db/get', { path })).status, 401);
});
