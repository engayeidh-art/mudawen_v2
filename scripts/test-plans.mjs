// «انطلاقة» و«محترف», extra reports, review visits and the free month, on a throwaway local database (never the live one).
//   npm run test:plans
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
const ADMIN = 'owner1';
const out = mkdtempSync(join(tmpdir(), 'mudawen-plans-'));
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
const ws = () => get('workspaces/w');
const ms = (v) => (typeof v === 'number' ? v : Date.parse(v));
const near = (v, days) => assert.ok(Math.abs(ms(v) - Date.now() - days * DAY) < 60000, `${v} is not in ${days} days`);

const PLANS = {
  basic_monthly: { name: 'انطلاقة', tier: 'basic', billingPeriod: 'monthly', priceSar: 49, creditsIncluded: 5 },
  pro_monthly: { name: 'محترف', tier: 'pro', billingPeriod: 'monthly', priceSar: 99, creditsIncluded: 10, freeRevisits: 1 },
  extra_report: { name: 'تقرير إضافي', unit: 'report', billingPeriod: 'pack', priceSar: 25, creditsIncluded: 1 },
  revisit_visit: { name: 'زيارة مراجعة', unit: 'revisit', billingPeriod: 'pack', priceSar: 15, creditsIncluded: 1, startsAt: Date.now() - 2 * DAY },
  old59: { name: 'اشتراك شهري', billingPeriod: 'monthly', priceSar: 59, creditsIncluded: 5 },
};
const launch = async () => {
  for (const [id, p] of Object.entries(PLANS)) await put(`plans/${id}`, { ...p, active: id !== 'old59' });
};
const account = (more = {}) => put('workspaces/w', { name: 'مكتب', ownerId: 'eng', memberIds: ['eng'], planId: 'starter_trial', planName: 'تجريبية', reportCredits: 0, maxMembers: 1, ...more });
const visit = (id, n, reviewed = true) => ({ id, visitNumber: n, date: '2027-01-01', records: { d1: { status: 'done', reviewed } } });
const report = (id, more = {}) =>
  put(`workspaces/w/reports/${id}`, { title: 'فيلا', clientName: 'عميل', city: 'الرياض', status: 'draft', createdByUid: 'eng', creditConsumed: false, propertyType: 'فيلا', ...more });
const issue = (reportId) => post('/api/reports/issue', { workspaceId: 'w', reportId, defects: [] }, 'eng');
const visitIssue = (reportId, visitId, uid = 'eng') => post('/api/reports/revisit', { workspaceId: 'w', reportId, visitId }, uid);
let n = 0;
async function buy(planId, quantity = 1) {
  const id = `req${++n}`;
  await put(`paymentRequests/${id}`, { workspaceId: 'w', userId: 'eng', planId, status: 'pending', quantity });
  const r = await post('/api/admin/credits', { action: 'approve_payment', workspaceId: 'w', requestId: id, planId, grantedCredits: PLANS[planId].creditsIncluded * quantity }, ADMIN);
  assert.equal(r.status, 200, JSON.stringify(r));
}
const signUp = (uid, email, sce) => {
  const t = { __serverTimestamp: true };
  return post('/api/db/write', { ops: [
    { type: 'set', path: `workspaces/ws_${uid}`, data: { name: 'م. جديد', type: 'solo', ownerId: uid, memberIds: [uid], memberRoles: { [uid]: 'owner' }, invitedEmails: [], invitedRoles: {}, planId: 'starter_trial', planName: 'الباقة التجريبية المجانية', reportCredits: 2, maxMembers: 1, subscriptionExpiresAt: '', createdAt: t, updatedAt: t } },
    { type: 'set', path: `users/${uid}`, data: { uid, email, fullName: 'مهندس جديد', sceNumber: sce, phone: '0500000000', identityLocked: true, specialty: 'مدني', officeName: '', stampDataUrl: '', activeWorkspaceId: `ws_${uid}`, createdAt: t, updatedAt: t } },
  ] }, uid, email);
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
  await put(`admins/${ADMIN}`, { role: 'owner' });
  await put('users/eng', { fullName: 'eng', activeWorkspaceId: 'w' });
});
after(async () => {
  await mf?.dispose();
  jwks?.close();
  rmSync(out, { recursive: true, force: true });
});

test('before activation nothing changes', async () => {
  const r = await signUp('early', 'early@example.com', '1');
  assert.equal(r.status, 200, JSON.stringify(r));
  const w = await get('workspaces/ws_early');
  assert.equal(w.reportCredits, 2);
  assert.equal(w.proUntil, undefined);
  await account({ reportCredits: 3 });
  await report('r0');
  assert.equal((await issue('r0')).status, 200);
  assert.equal((await ws()).reportCredits, 2);
});

test('a new engineer gets one free month with 10 reports, once per person', async () => {
  await launch();
  assert.equal((await signUp('new1', 'new.one@gmail.com', '777')).status, 200);
  const w = await get('workspaces/ws_new1');
  assert.equal(w.reportCredits, 10);
  assert.equal(w.monthlyCredits, 10);
  near(w.proUntil, 30);
  near(w.monthlyCreditsExpireAt, 30);
  // Deletes the account and signs up again: same mailbox, then same membership number
  await db.prepare("DELETE FROM docs WHERE path IN ('workspaces/ws_new1','users/new1')").run();
  for (const [uid, email, sce] of [['new2', 'newone+x@gmail.com', '778'], ['new3', 'other@example.com', '777']]) {
    assert.equal((await signUp(uid, email, sce)).status, 200);
    const again = await get(`workspaces/ws_${uid}`);
    assert.equal(again.reportCredits, 0);
    assert.equal(again.proUntil, undefined);
  }
});

test('nobody gives themselves a plan from the browser', async () => {
  await account();
  const t = { __serverTimestamp: true };
  for (const data of [{ proUntil: Date.now() + DAY }, { monthlyCredits: 9 }, { revisitCredits: 9 }, { reportCredits: 9 }]) {
    const r = await post('/api/db/write', { ops: [{ type: 'update', path: 'workspaces/w', data: { ...data, updatedAt: t } }] }, 'eng');
    assert.equal(r.status, 403, JSON.stringify(data));
  }
  await report('r1', { creditConsumed: true });
  const r = await post('/api/db/write', { ops: [{ type: 'update', path: 'workspaces/w/reports/r1', data: { issuedVisits: { v1: { at: 'x' } }, updatedAt: t } }] }, 'eng');
  assert.equal(r.status, 403);
});

test('plan reports are used first and end with the period, extra reports stay', async () => {
  await account({ reportCredits: 2 });
  await buy('basic_monthly');
  let w = await ws();
  assert.deepEqual([w.reportCredits, w.monthlyCredits], [7, 5]);
  near(w.monthlyCreditsExpireAt, 30);
  await buy('extra_report', 3);
  await report('r2');
  assert.equal((await issue('r2')).status, 200);
  w = await ws();
  assert.deepEqual([w.reportCredits, w.monthlyCredits], [9, 4]);
  // The period ends with 4 unused: 5 that never end are left, and the sixth is refused
  await account({ ...w, reportCredits: 5, monthlyCredits: 4, monthlyCreditsExpireAt: Date.now() - 1000 });
  await report('r3');
  await report('r4');
  assert.equal((await issue('r3')).status, 200);
  assert.equal((await issue('r4')).status, 402);
  // The next purchase drops what ended
  await buy('basic_monthly');
  w = await ws();
  assert.deepEqual([w.reportCredits, w.monthlyCredits], [5, 5]);
});

test('renewing early and moving up lose nothing', async () => {
  await account();
  await buy('basic_monthly');
  await buy('basic_monthly');
  let w = await ws();
  near(w.monthlyCreditsExpireAt, 60);
  assert.equal(w.reportCredits, 10);
  await buy('pro_monthly');
  w = await ws();
  assert.equal(w.reportCredits, 20);
  near(w.proUntil, 30);
  near(w.monthlyCreditsExpireAt, 60);
});

test('the logo goes on reports of «محترف» only', async () => {
  const brand = { companyLogoDataUrl: 'data:image/png;base64,AAAA', companyName: 'مكتب' };
  await account({ ...brand, reportCredits: 2 });
  await report('b1');
  const a = await issue('b1');
  assert.equal((await get(`publicReports/${a.verifyCode}`)).companyLogoDataUrl || '', '');
  await buy('pro_monthly');
  await report('b2');
  const b = await issue('b2');
  assert.equal((await get(`publicReports/${b.verifyCode}`)).companyLogoDataUrl, brand.companyLogoDataUrl);
});

test('review visits: first free with «محترف», then paid once each', async () => {
  const first = new Date().toISOString();
  const base = { creditConsumed: true, status: 'published', verifyCode: 'ABCD2345', revisionNumber: 1, firstIssuedAt: first };
  await account();
  await buy('pro_monthly');
  await report('v', { ...base, followUpVisits: [visit('v1', 1), visit('v2', 2)] });
  assert.equal((await visitIssue('v', 'v1', 'stranger')).status, 403);
  assert.equal((await visitIssue('v', 'v1')).cost, 'free');
  assert.equal((await visitIssue('v', 'v1')).cost, 'issued');
  assert.equal((await visitIssue('v', 'v2')).status, 402);
  await buy('revisit_visit', 2);
  // Two taps together pay once
  const both = await Promise.all([visitIssue('v', 'v2'), visitIssue('v', 'v2')]);
  assert.equal(both.filter((r) => r.cost === 'paid').length, 1);
  assert.equal((await ws()).revisitCredits, 1);
  // «انطلاقة» pays from the first visit
  await account({ revisitCredits: 1 });
  await buy('basic_monthly');
  await report('v3', { ...base, followUpVisits: [visit('v1', 1)] });
  assert.equal((await visitIssue('v3', 'v1')).cost, 'paid');
  assert.equal((await ws()).reportCredits, 5);
});

test('re-issuing does not hand over an unpaid visit, and older reports keep free visits', async () => {
  const base = { creditConsumed: true, status: 'published', verifyCode: 'ABCD2346', revisionNumber: 1, followUpVisits: [visit('v1', 1)] };
  await account();
  await report('n1', { ...base, firstIssuedAt: new Date().toISOString() });
  assert.equal((await issue('n1')).code, 'visit_not_issued');
  await report('o1', { ...base, firstIssuedAt: new Date(Date.now() - 5 * DAY).toISOString() });
  assert.equal((await visitIssue('o1', 'v1')).cost, 'issued');
  assert.notEqual((await issue('o1')).code, 'visit_not_issued');
});

test('the admin gives a month and ends it', async () => {
  await account({ reportCredits: 92 });
  assert.equal((await post('/api/admin/credits', { action: 'grant_plan', workspaceId: 'w', tier: 'pro', reports: 10, planId: 'pro_monthly', planName: 'محترف' }, 'eng')).status, 403);
  assert.equal((await post('/api/admin/credits', { action: 'grant_plan', workspaceId: 'w', tier: 'pro', reports: 10, planId: 'pro_monthly', planName: 'محترف' }, ADMIN)).status, 200);
  assert.equal((await ws()).reportCredits, 102);
  assert.equal((await post('/api/admin/credits', { action: 'end_plan', workspaceId: 'w' }, ADMIN)).status, 200);
  const w = await ws();
  assert.equal(w.reportCredits, 92);
  assert.ok(ms(w.proUntil) <= Date.now());
});
