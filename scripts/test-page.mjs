// «صفحة المهندس», on a throwaway local database (never the live one).
//   npm run test:page
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const DAY = 86400000;
const out = mkdtempSync(join(tmpdir(), 'mudawen-page-'));
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
let mf, jwks, db;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(uid, email = `${uid}@example.com`) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ aud: 'mudawen-f8185', iss: 'https://securetoken.google.com/mudawen-f8185', sub: uid, email, email_verified: true, iat: now, exp: now + 3600 })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey, 'base64url')}`;
}
const post = async (path, body, uid, email) => {
  const r = await mf.dispatchFetch('https://mudawen.test' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken(uid, email)}` },
    body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json()) };
};
async function put(path, data) {
  const s = path.split('/');
  const at = Date.now() - 3600000;
  await db
    .prepare('INSERT OR REPLACE INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(path, s.slice(0, -2).join('/'), s.at(-2), s.at(-1), s[0] === 'workspaces' ? s[1] : '', JSON.stringify(data), at, at)
    .run();
}
const get = async (path) => {
  const r = await db.prepare('SELECT data FROM docs WHERE path = ?').bind(path).first();
  return r && JSON.parse(r.data);
};
before(async () => {
  execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', out], { stdio: 'pipe', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  jwks = createServer((_q, r) => r.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }] }))).listen(0, '127.0.0.1');
  await new Promise((r) => jwks.once('listening', r));
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: readFileSync(join(out, 'index.js'), 'utf8'), compatibilityDate: '2026-12-01',
    d1Databases: ['DB'], r2Buckets: ['MEDIA'], images: { binding: 'IMAGES' },
    bindings: { FIREBASE_PROJECT_ID: 'mudawen-f8185', JWKS_URL: `http://127.0.0.1:${jwks.address().port}/` },
    serviceBindings: { ASSETS: () => new Response('app') },
  }));
  db = await mf.getD1Database('DB');
  for (const f of readdirSync('migrations').sort()) {
    const sql = readFileSync(join('migrations', f), 'utf8').replace(/--.*$/gm, '');
    for (const s of sql.split(/;\s*\n(?!\s*(?:END|UPDATE|INSERT|DELETE|SELECT|ON CONFLICT)\b)/i)) if (s.trim()) await db.prepare(s.trim().replace(/;$/, '')).run();
  }
  await seed();
});
after(async () => {
  await mf?.dispose();
  jwks?.close();
  rmSync(out, { recursive: true, force: true });
});


const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const CODE = 'MDWTESTCODE00001';
const bucket = () => mf.getR2Bucket('MEDIA');
const open = (path, init) => mf.dispatchFetch('https://mudawen.test' + path, { redirect: 'manual', ...init });
const engineer = async (uid, name, ws = {}) => {
  await put(`users/${uid}`, { uid, fullName: name, sceNumber: '123456', phone: '0501234567', specialty: 'هندسة مدنية', activeWorkspaceId: `w_${uid}` });
  await put(`workspaces/w_${uid}`, { ownerId: uid, memberIds: [uid], planId: 'x', reportCredits: 1, ...ws });
};
const form = (more = {}) => ({
  workspaceId: 'w_eng', slug: 'ahmad', published: true, imageKind: 'photo', imageDataUrl: PNG, bio: 'خبرة <script>alert(1)</script>', city: 'الرياض',
  services: ['فحص فيلا', ' '], whatsapp: '٠٥٠١٢٣٤٥٦٧', show: { sce: true, count: true, whatsapp: true, inReports: true }, sample: { reportId: 'r1', defectIds: ['d1', 'd2', 'd3'] }, ...more,
});
const save = (more, uid = 'eng') => post('/api/page/save', form(more), uid);
const ofReport = async () => (await (await open('/api/page/of-report', { method: 'POST', body: JSON.stringify({ code: CODE }) })).json()).slug;
const keys = async () => (await (await bucket()).list({ prefix: 'ws/w_eng/rep/r1/page_' })).objects.map((o) => o.key);

async function seed() {
  await engineer('eng', 'أحمد سالم');
  await engineer('two', 'خالد فهد');
  await put('workspaces/w_eng/reports/r1', { title: 'فيلا العميل سعد', clientName: 'سعد ناصر العتيبي', clientPhone: '0559998877', deedNumber: '310112233', district: 'الملقا', city: 'الرياض', propertyType: 'فيلا', createdByUid: 'eng', creditConsumed: true, verifyCode: CODE, firstIssuedAt: '2026-12-20T10:00:00Z' });
  await put('workspaces/w_eng/reports/draft', { title: 'مسودة', createdByUid: 'eng', creditConsumed: false });
  await put(`publicReports/${CODE}`, { verifyCode: CODE, workspaceId: 'w_eng', reportId: 'r1', isValid: true });
  const note = (id, n, more) => put(`publicReports/${CODE}/defects/${id}`, { title: `ملاحظة ${n}`, section: 'كهرباء', category: 'electrical', actionType: 'طارئ', floor: 'الأرضي', room: 'مجلس سعد', orderIndex: n, photos: [{ id: `ph${n}`, url: `media://ph${n}` }], ...more });
  await note('d1', 1, { description: 'وصف' });
  await note('d2', 2, { description: 'كما أفاد سعد ناصر في الموقع' });
  await note('d3', 3, { photos: [] });
  await (await bucket()).put('ws/w_eng/rep/r1/ph1', Buffer.from(PNG.split(',')[1], 'base64'), { httpMetadata: { contentType: 'image/png' } });
}

test('a page opens once published, without anything about the client', async () => {
  assert.equal((await open('/e/ahmad')).status, 404);
  const choices = await post('/api/page/sample', { workspaceId: 'w_eng', reportId: 'r1' }, 'eng');
  assert.deepEqual(choices.items.map((i) => i.defectId), ['d1', 'd3'], 'a finding that names the client is not offered');
  assert.equal((await save({ published: false })).status, 200);
  assert.equal((await open('/e/ahmad')).status, 404);
  assert.equal(await ofReport(), null);
  const r = await save();
  assert.equal(r.status, 200, JSON.stringify(r));
  const res = await open('/e/ahmad');
  const page = await res.text();
  assert.equal(res.status, 200);
  for (const s of ['أحمد سالم', '123456', 'wa.me/966501234567', 'فحص فيلا', 'ملاحظة 1', 'ملاحظة 3', '<dd>1</dd>', '&lt;script&gt;']) assert.ok(page.includes(s), s);
  for (const s of ['سعد', 'الملقا', '310112233', CODE, 'ملاحظة 2', '<script', 'مجلس', '@example.com']) assert.ok(!page.includes(s), s);
  assert.equal(await ofReport(), 'ahmad');
  assert.equal((await open('/e/ahmad/photo')).headers.get('content-type'), 'image/png');
  const [key] = await keys();
  const photo = await open(`/e/ahmad/${key.split('/').at(-1)}`);
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('content-type'), 'image/jpeg', 'made small again, so nothing hidden in the file goes out');
  assert.ok((await photo.arrayBuffer()).byteLength > 0);
  // Only the copies on the page: not another photo of the report
  assert.equal((await open('/e/ahmad/ph1')).status, 404);
});

test('what the engineer turns off is not in the page', async () => {
  await save({ show: {}, sample: null });
  const page = await (await open('/e/ahmad')).text();
  for (const s of ['123456', 'wa.me', '<dl', 'ملاحظة 1']) assert.ok(!page.includes(s), s);
  assert.equal(await ofReport(), null);
  assert.deepEqual(await keys(), [], 'photos of a removed sample are deleted');
});

test('names: taken, reserved, renamed', async () => {
  await save();
  assert.equal((await save({ workspaceId: 'w_two', sample: null }, 'two')).code, 'slug');
  for (const slug of ['admin', 'ab', 'عايض', '-a-', 'a/b']) assert.equal((await save({ slug })).code, 'slug', slug);
  assert.equal((await save({ slug: 'eng-ahmad' })).status, 200);
  const old = await open('/e/ahmad');
  assert.equal(old.status, 302);
  assert.equal(old.headers.get('location'), 'https://mudawen.test/e/eng-ahmad');
  assert.equal((await save({ workspaceId: 'w_two', sample: null }, 'two')).code, 'slug', 'the old name stays his');
  // Both ask for a free name together: one gets it
  const both = await Promise.all([save({ slug: 'same' }), save({ slug: 'same', workspaceId: 'w_two', sample: null }, 'two')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  await save({ slug: 'ahmad' });
});

test('nobody reaches another page or writes around the checks', async () => {
  assert.equal((await save({}, 'two')).status, 403);
  assert.equal((await post('/api/page/mine', { workspaceId: 'w_eng' }, 'two')).status, 403);
  assert.equal((await open('/api/page/mine', { method: 'POST', body: '{"workspaceId":"w_eng"}' })).status, 401);
  for (const path of ['users/two/page/main', 'engineerSlugs/free-name']) {
    assert.equal((await post('/api/db/write', { ops: [{ type: 'set', path, data: { uid: 'two' } }] }, 'two')).status, 403);
  }
  assert.equal((await save({ imageDataUrl: 'data:image/svg+xml;base64,AAAA' })).status, 400);
});

test('a withdrawn report takes its sample and its link with it', async () => {
  await save();
  const r = await get('workspaces/w_eng/reports/r1');
  await put('workspaces/w_eng/reports/r1', { ...r, withdrawnAt: '2027-01-01T00:00:00Z' });
  const page = await (await open('/e/ahmad')).text();
  assert.ok(!page.includes('ملاحظة 1') && !page.includes('<dd>1</dd>'));
  await put('workspaces/w_eng/reports/r1', r);
  assert.ok((await (await open('/e/ahmad')).text()).includes('ملاحظة 1'));
});

test('the page hides when «محترف» ends and comes back with it', async () => {
  await put('plans/pro_monthly', { active: true, tier: 'pro', billingPeriod: 'monthly', priceSar: 99 });
  const state = (until, pro = until) => engineer('eng', 'أحمد سالم', { monthlyCreditsExpireAt: Date.now() + until, proUntil: Date.now() + pro });
  await state(DAY);
  assert.equal((await open('/e/ahmad')).status, 200);
  await state(DAY, -DAY); // «انطلاقة»
  assert.equal((await open('/e/ahmad')).status, 404);
  assert.equal(await ofReport(), null);
  assert.equal((await save()).code, 'pro_only');
  await state(-DAY);
  assert.equal((await open('/e/ahmad')).status, 404);
  await state(30 * DAY);
  assert.ok((await (await open('/e/ahmad')).text()).includes('ملاحظة 1'));
});
