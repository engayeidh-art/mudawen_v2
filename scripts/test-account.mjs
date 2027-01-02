// «حذف الحساب» on a throwaway local database and photo store (never the live ones).
//   npm run test:account
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const out = mkdtempSync(join(tmpdir(), 'mudawen-account-'));
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
let mf, jwks, db, media;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(uid, signedInAgo = 5, email = `${uid}@example.com`) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ aud: 'mudawen-f8185', iss: 'https://securetoken.google.com/mudawen-f8185', sub: uid, email, email_verified: true, auth_time: now - signedInAgo, iat: now, exp: now + 3600 })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey, 'base64url')}`;
}
const del = async (token, body = { confirm: 'delete' }) => {
  const r = await mf.dispatchFetch('https://mudawen.test/api/account/delete', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json()) };
};
async function put(path, data) {
  const s = path.split('/');
  await db.prepare('INSERT OR REPLACE INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at) VALUES (?,?,?,?,?,?,1,1)')
    .bind(path, s.slice(0, -2).join('/'), s.at(-2), s.at(-1), s[0] === 'workspaces' ? s[1] : '', JSON.stringify(data)).run();
}
const paths = async () => (await db.prepare('SELECT path FROM docs ORDER BY path').all()).results.map((r) => r.path);

before(async () => {
  execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', out], { stdio: 'pipe', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  jwks = createServer((_q, r) => r.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }] }))).listen(0, '127.0.0.1');
  await new Promise((r) => jwks.once('listening', r));
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: readFileSync(join(out, 'index.js'), 'utf8'), compatibilityDate: '2026-12-01',
    d1Databases: ['DB'], r2Buckets: ['MEDIA'],
    bindings: { FIREBASE_PROJECT_ID: 'mudawen-f8185', JWKS_URL: `http://127.0.0.1:${jwks.address().port}/` },
    serviceBindings: { ASSETS: () => new Response('app') },
  }));
  db = await mf.getD1Database('DB');
  media = await mf.getR2Bucket('MEDIA');
  for (const f of readdirSync('migrations').sort()) {
    const sql = readFileSync(join('migrations', f), 'utf8').replace(/--.*$/gm, '');
    for (const s of sql.split(/;\s*\n(?!\s*(?:END|UPDATE|INSERT|DELETE|SELECT|ON CONFLICT)\b)/i)) if (s.trim()) await db.prepare(s.trim().replace(/;$/, '')).run();
  }
  await put('users/eng', { fullName: 'eng' });
  await put('users/eng/clientProjects/c1', { n: 1 });
  await put('users/engineer2', { fullName: 'other' });
  await put('users/eng/page/main', { slug: 'eng-new', published: true });
  for (const [name, uid] of [['eng-old', 'eng'], ['eng-new', 'eng'], ['other', 'engineer2']]) await put(`engineerSlugs/${name}`, { uid });
  await put('workspaces/ws1/phrasebook/lib_1', { libraryTitle: 'x', title: 'y' });
  await put('workspaces/ws1/phrasebook/own', { title: 'z' });
  await put('workspaces/ws1', { ownerId: 'eng', memberIds: ['eng'] });
  await put('workspaces/ws1/reports/r1', { verifyCode: 'CODE1' });
  await put('workspaces/ws1/reports/r1/defects/d1', { title: 'x' });
  await put('workspaces/ws1/clients/c', { name: 'client' });
  await put('workspaces/ws10', { ownerId: 'engineer2', memberIds: ['engineer2', 'eng'], memberRoles: { engineer2: 'owner', eng: 'inspector' } });
  await put('workspaces/ws10/reports/r2', {});
  await put('workspaces/team', { ownerId: 'lead', memberIds: ['lead', 'engineer2'] });
  await put('publicReports/CODE1', { workspaceId: 'ws1' });
  await put('publicReports/CODE1/defects/d1', {});
  await put('publicVerifications/CODE1', { workspaceId: 'ws1' });
  await put('publicReports/CODE2', { workspaceId: 'ws10' });
  await put('profileChangeRequests/p1', { userId: 'eng' });
  await put('feedback/eng_r1', { userId: 'eng', userName: 'eng', rating: 5 });
  await put('feedback/engineer2_r2', { userId: 'engineer2', userName: 'other', rating: 4 });
  await put('paymentRequests/pay1', { workspaceId: 'ws1' });
  await put('admins/boss', {});
  await db.prepare("INSERT INTO ai_connections VALUES ('c1','eng','x','Claude',1,1,1,NULL)").run();
  await db.prepare("INSERT INTO ai_tokens VALUES ('h1','c1','access',9,NULL)").run();
  for (const k of ['ws/ws1/rep/r1/p1', 'ws/ws1/rep/r1/p2', 'ws/ws10/rep/r2/p3']) await media.put(k, 'x');
});
after(async () => {
  await mf?.dispose();
  jwks?.close();
  rmSync(out, { recursive: true, force: true });
});

test('refused, with nothing deleted', async () => {
  const before = await paths();
  assert.equal((await del(null)).status, 401);
  assert.equal((await del(idToken('eng'), {})).error, 'not_confirmed');
  assert.equal((await del(idToken('eng', 3600))).error, 'sign_in_again');
  assert.equal((await del(idToken('lead'))).error, 'has_members');
  assert.equal((await del(idToken('boss'))).error, 'platform_admin');
  assert.deepEqual(await paths(), before);
});

test('only what belongs to the engineer goes', async () => {
  assert.equal((await del(idToken('eng'))).status, 200);
  assert.deepEqual(await paths(), [
    'admins/boss', 'engineerSlugs/other', 'feedback/engineer2_r2', 'paymentRequests/pay1', 'publicReports/CODE2', 'users/engineer2', 'workspaces/team', 'workspaces/ws10', 'workspaces/ws10/reports/r2',
  ]);
  const ws10 = JSON.parse((await db.prepare("SELECT data FROM docs WHERE path = 'workspaces/ws10'").first()).data);
  assert.deepEqual([ws10.memberIds, ws10.memberRoles], [['engineer2'], { engineer2: 'owner' }]);
  assert.deepEqual((await media.list()).objects.map((o) => o.key), ['ws/ws10/rep/r2/p3']);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM ai_tokens').first('n'), 0);
  // Again, e.g. after a lost reply: still fine
  assert.equal((await del(idToken('eng'))).status, 200);
});

test('deleting the account does not bring the free month back', async () => {
  await put('plans/pro', { name: 'محترف', tier: 'pro', billingPeriod: 'monthly', priceSar: 99, creditsIncluded: 10, active: true });
  const t = { __serverTimestamp: true };
  const signUp = async (uid, email, sce) => {
    const ops = [
      { type: 'set', path: `workspaces/ws_${uid}`, data: { name: 'م. جديد', type: 'solo', ownerId: uid, memberIds: [uid], memberRoles: { [uid]: 'owner' }, invitedEmails: [], invitedRoles: {}, planId: 'starter_trial', planName: 'الباقة التجريبية المجانية', reportCredits: 2, maxMembers: 1, subscriptionExpiresAt: '', createdAt: t, updatedAt: t } },
      { type: 'set', path: `users/${uid}`, data: { uid, email, fullName: 'مهندس جديد', sceNumber: sce, phone: '0500000000', identityLocked: true, specialty: 'مدني', officeName: '', stampDataUrl: '', activeWorkspaceId: `ws_${uid}`, createdAt: t, updatedAt: t } },
    ];
    const r = await mf.dispatchFetch('https://mudawen.test/api/db/write', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken(uid, 5, email)}` }, body: JSON.stringify({ ops }),
    });
    assert.equal(r.status, 200, await r.text());
    return JSON.parse((await db.prepare('SELECT data FROM docs WHERE path = ?').bind(`workspaces/ws_${uid}`).first()).data).reportCredits;
  };
  assert.equal(await signUp('new1', 'new@example.com', '777'), 10);
  assert.equal((await del(idToken('new1', 5, 'new@example.com'))).status, 200);
  assert.ok(!(await paths()).some((p) => p.includes('new1')));
  assert.equal(await signUp('new2', 'new@example.com', '888'), 0, 'same mailbox');
  assert.equal(await signUp('new3', 'other@example.com', '777'), 0, 'same membership number');
});
