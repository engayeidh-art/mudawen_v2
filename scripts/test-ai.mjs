// «ربط الذكاء الاصطناعي» end to end, on a throwaway local database and photo store (never the live ones).
//   npm run test:ai
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import sharp from 'sharp';

const O = 'https://mudawen.test';
const out = mkdtempSync(join(tmpdir(), 'mudawen-ai-'));
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
let mf, jwks, db;

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function idToken(uid, email = `${uid}@example.com`) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ aud: 'mudawen-f8185', iss: 'https://securetoken.google.com/mudawen-f8185', sub: uid, email, email_verified: true, iat: now, exp: now + 3600 })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey, 'base64url')}`;
}
const call = (path, init) => mf.dispatchFetch(O + path, init);
const post = async (path, body, token) => {
  const r = await call(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const form = async (body) => {
  const r = await call('/api/oauth/token', { method: 'POST', body: new URLSearchParams(body) });
  return { status: r.status, ...(await r.json()) };
};

const OLD = Date.now() - 3600000;
async function put(path, data, at = OLD) {
  const s = path.split('/');
  await db
    .prepare('INSERT OR REPLACE INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(path, s.slice(0, -2).join('/'), s.at(-2), s.at(-1), s[0] === 'workspaces' ? s[1] : '', JSON.stringify(data), at, at)
    .run();
}
const get = async (path) => {
  const r = await db.prepare('SELECT data FROM docs WHERE path = ?').bind(path).first();
  return r && JSON.parse(r.data);
};
const D = (id, rep = 'rep1') => `workspaces/ws1/reports/${rep}/defects/${id}`;
const photo = (id) => ({ id, url: `/m/ws1/rep1/${id}`, storagePath: '', syncState: 'synced' });
const note = (id, i, more = {}) => ({
  reportId: 'rep1', workspaceId: 'ws1', floor: 'الدور الأرضي', room: 'المجلس', category: 'التشطيبات', title: 'تشققات في الجدار', description: 'وصف', recommendation: 'توصية',
  resolutionStatus: 'open', photos: [photo(`p${i}`)], photoId: `p${i}`, photoUrl: `/m/ws1/rep1/p${i}`, orderIndex: i, approved: true, approvedAt: 'x', ...more,
});
async function seed() {
  await db.prepare('DELETE FROM docs').run();
  for (const u of ['eng', 'mate', 'boss']) await put(`users/${u}`, { fullName: u, activeWorkspaceId: 'ws1' });
  await put('workspaces/ws1', { name: 'مكتب', ownerId: 'eng', memberIds: ['eng', 'mate'] });
  await put('workspaces/ws2', { name: 'آخر', ownerId: 'boss', memberIds: ['boss'] });
  const rep = (by, more = {}) => ({ title: `فيلا ${by}`, clientName: 'عميل', status: 'draft', createdByUid: by, creditConsumed: false, propertyType: 'فيلا', ...more });
  await put('workspaces/ws1/reports/rep1', rep('eng'));
  await put('workspaces/ws1/reports/issued', rep('eng', { status: 'published', creditConsumed: true }));
  await put('workspaces/ws1/reports/trashed', rep('eng', { trashedAt: 5 }));
  await put('workspaces/ws1/reports/matesrep', rep('mate'));
  await put('workspaces/ws2/reports/other', rep('boss'));
  await put(D('n1'), note('n1', 1));
  await put(D('n2'), note('n2', 2, { room: 'المطبخ' }));
  await put(D('n3'), note('n3', 3, { title: '', description: '', recommendation: '', photos: [photo('p3'), photo('p4')], approved: false }));
  await put(D('x1', 'issued'), note('x1', 1, { reportId: 'issued' }));
}

const CB = 'https://claude.ai/api/mcp/auth_callback';
async function connect(uid, { write = true, redirect = CB, email } = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const reg = await post('/api/oauth/register', { client_name: 'Claude', redirect_uris: [redirect] });
  const params = { client_id: reg.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 's1', resource: `${O}/mcp` };
  const d = await post('/api/ai/decide', { params, allow: true, write }, idToken(uid, email));
  assert.equal(d.status, 200, JSON.stringify(d));
  const u = new URL(d.redirect);
  assert.equal(u.searchParams.get('state'), 's1');
  const grant = { grant_type: 'authorization_code', code: u.searchParams.get('code'), client_id: reg.client_id, redirect_uri: redirect, code_verifier: verifier };
  return { grant, params, client_id: reg.client_id };
}
async function client(uid, o) {
  const { grant, client_id } = await connect(uid, o);
  const t = await form(grant);
  assert.equal(t.status, 200);
  const rpc = async (method, params = {}, headers = {}) => {
    const r = await call('/mcp', { method: 'POST', headers: { authorization: `Bearer ${t.access_token}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return { status: r.status, ...(await r.json()) };
  };
  const tool = async (name, args = {}) => {
    const r = await rpc('tools/call', { name, arguments: args });
    if (r.error) return { error: r.error.message };
    const first = r.result.content[0].text;
    return r.result.isError ? { error: first } : { ...JSON.parse(first), content: r.result.content };
  };
  const notes = async () => (await tool('get_inspection', { report_id: 'rep1' })).notes;
  return { ...t, client_id, rpc, tool, notes, ref: async (...ids) => (await notes()).filter((n) => ids.includes(n.note_id)).map(({ note_id, version }) => ({ note_id, version })) };
}

before(async () => {
  execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', out], { stdio: 'pipe', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  jwks = createServer((_q, r) => r.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }] }))).listen(0, '127.0.0.1');
  await new Promise((r) => jwks.once('listening', r));
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: readFileSync(join(out, 'index.js'), 'utf8'), compatibilityDate: '2026-12-01',
    d1Databases: ['DB'], r2Buckets: ['MEDIA'], images: { binding: 'IMAGES' },
    bindings: { FIREBASE_PROJECT_ID: 'mudawen-f8185', JWKS_URL: `http://127.0.0.1:${jwks.address().port}/` },
    serviceBindings: { ASSETS: () => new Response('<!doctype html><title>app</title>', { headers: { 'content-type': 'text/html' } }) },
  }));
  db = await mf.getD1Database('DB');
  const files = readdirSync('migrations').sort();
  const run = async (f) => {
    // One statement at a time; triggers hold their own semicolons
    const sql = readFileSync(join('migrations', f), 'utf8').replace(/--.*$/gm, '');
    for (const s of sql.split(/;\s*\n(?!\s*(?:END|UPDATE|INSERT|DELETE|SELECT|ON CONFLICT)\b)/i)) if (s.trim()) await db.prepare(s.trim().replace(/;$/, '')).run();
  };
  for (const f of files.filter((f) => !f.includes('_ai'))) await run(f);
  await seed();
  // Before its tables exist the feature only says it is off
  assert.equal((await post('/api/ai/connections', {}, idToken('eng'))).error, 'not_enabled');
  const r = await call('/mcp', { method: 'POST', headers: { authorization: 'Bearer mdwa_x' }, body: '{}' });
  assert.equal(r.status, 503);
  await r.text();
  await run(files.find((f) => f.includes('_ai')));
  const media = await mf.getR2Bucket('MEDIA');
  for (const p of ['p1', 'p2', 'p3']) {
    const img = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#a87', noise: { type: 'gaussian', mean: 128, sigma: 25 } } }).webp().toBuffer();
    await media.put(`ws/ws1/rep/rep1/${p}`, img, { httpMetadata: { contentType: 'image/webp' } });
  }
});
after(async () => {
  await mf?.dispose();
  jwks?.close();
  rmSync(out, { recursive: true, force: true });
});

test('discovery and the way in', async () => {
  const r = await call('/mcp', { method: 'POST', body: '{}' });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /resource_metadata="https:\/\/mudawen\.test\/\.well-known\/oauth-protected-resource/);
  await r.text();
  const m = await (await call('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(m.resource, `${O}/mcp`);
  const page = await call('/api/oauth/authorize?x=1');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.match(await page.text(), /doctype/);
  assert.equal((await post('/api/oauth/register', { client_name: 'x', redirect_uris: ['https://evil.example/cb'] })).status, 400);
  assert.equal((await post('/api/oauth/register', { client_name: 'x', redirect_uris: ['https://claude.ai.evil.example/api/mcp/auth_callback'] })).status, 400);
});

test('codes and tokens', async () => {
  const c = await connect('eng');
  assert.equal((await form({ ...c.grant, code_verifier: 'wrong' })).error, 'invalid_grant');
  assert.equal((await form(c.grant)).error, 'invalid_grant', 'a failed try uses the code up');
  const c2 = await connect('eng');
  const t = await form(c2.grant);
  assert.equal(t.status, 200);
  assert.equal((await form(c2.grant)).error, 'invalid_grant', 'a code works once');
  const again = { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: c2.client_id };
  assert.equal((await form({ ...again, client_id: 'mdw1.other' })).error, 'invalid_grant');
  const t2 = await form(again);
  assert.equal(t2.status, 200);
  await db.prepare('UPDATE ai_tokens SET used_at = used_at - 120000 WHERE used_at IS NOT NULL').run();
  assert.equal((await form(again)).error, 'invalid_grant');
  assert.equal((await form({ ...again, refresh_token: t2.refresh_token })).error, 'invalid_grant', 'reuse ends the connection');
  assert.equal((await post('/api/ai/decide', { params: { ...c.params, redirect_uri: 'http://localhost:1/x' }, allow: true }, idToken('eng'))).error, 'unknown_client');
  const no = await post('/api/ai/decide', { params: c.params, allow: false }, idToken('eng'));
  assert.equal(new URL(no.redirect).searchParams.get('error'), 'access_denied');
  assert.equal((await post('/api/ai/decide', { params: c.params, allow: true }, idToken('stranger'))).error, 'no_profile');
  assert.equal((await post('/api/ai/decide', { params: c.params, allow: true })).error, 'sign_in');
});

test('each engineer reaches only his own reports', async () => {
  const e = await client('eng');
  const ids = (await e.tool('list_inspections')).inspections.map((r) => r.report_id).sort();
  assert.deepEqual(ids, ['issued', 'rep1']);
  for (const id of ['matesrep', 'other', 'trashed', '../ws2/reports/other']) {
    assert.match((await e.tool('get_inspection', { report_id: id })).error, /لا يوجد/);
    assert.match((await e.tool('update_details', { report_id: id, city: 'x' })).error, /لا يوجد/);
  }
  const admin = await client('mate', { email: 'eng.ayeidh@gmail.com' });
  assert.deepEqual((await admin.tool('list_inspections')).inspections.map((r) => r.report_id), ['matesrep'], 'an admin email opens nothing more');
  await put('workspaces/ws1', { name: 'مكتب', ownerId: 'eng', memberIds: ['eng'] });
  assert.equal((await admin.tool('list_inspections')).total, 0, 'someone who left the office');
  await seed();
  // The app's own sign-in is no way into /mcp, and an MCP token no way into the app
  const r = await call('/mcp', { method: 'POST', headers: { authorization: `Bearer ${idToken('eng')}` }, body: '{}' });
  assert.equal(r.status, 401);
  await r.text();
  assert.equal((await post('/api/ai/connections', {}, e.access_token)).status, 401);
});

test('both protocol generations', async () => {
  const e = await client('eng');
  const i = await e.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(i.result.protocolVersion, '2025-06-18');
  assert.equal((await e.rpc('tools/list')).result.tools.length, 12);
  const v = '2026-07-28';
  const meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': v } };
  const h = (m, name) => ({ 'mcp-protocol-version': v, 'mcp-method': m, ...(name ? { 'mcp-name': name } : {}) });
  assert.deepEqual((await e.rpc('server/discover', meta, h('server/discover'))).result.supportedVersions, [v]);
  const l = await e.rpc('tools/list', meta, h('tools/list'));
  assert.equal(l.result.resultType, 'complete');
  assert.equal(l.result.cacheScope, 'private');
  const c = await e.rpc('tools/call', { ...meta, name: 'list_inspections' }, h('tools/call', 'list_inspections'));
  assert.equal(c.result.resultType, 'complete');
  const bad = await e.rpc('tools/call', { ...meta, name: 'list_inspections' }, h('tools/call', 'other'));
  assert.deepEqual([bad.status, bad.error.code], [400, -32020]);
  const old = await e.rpc('tools/list', {}, { 'mcp-protocol-version': '2020-01-01' });
  assert.deepEqual([old.status, old.error.code], [400, -32022]);
  assert.equal((await e.rpc('nope', meta, h('nope'))).status, 404);
  assert.equal((await e.rpc('tools/list', {}, { origin: 'https://evil.example' })).status, 403);
});

test('read only means read only', async () => {
  const e = await client('eng', { write: false });
  assert.equal((await e.rpc('tools/list')).result.tools.length, 4);
  assert.equal((await e.tool('update_details', { report_id: 'rep1', city: 'x' })).error, 'Unknown tool');
});

test('photos come small enough', async () => {
  const e = await client('eng');
  const r = await e.tool('view_photos', { report_id: 'rep1', note_id: 'n3' });
  const img = r.content.find((c) => c.type === 'image');
  assert.equal(img.mimeType, 'image/jpeg');
  assert.equal((await sharp(Buffer.from(img.data, 'base64')).metadata()).width, 640);
  assert.ok(JSON.stringify(r.content).length < 150000);
  assert.match(r.content.at(-1).text, /p4 .*غير متاحة/);
  const big = await e.tool('view_photos', { report_id: 'rep1', note_id: 'n1', detail: 'large' });
  assert.ok(big.content.find((c) => c.type === 'image').data.length <= 140000);
});

test('writing, approval and undo', async () => {
  await seed();
  const e = await client('eng');
  const lib = await e.tool('search_library', { query: 'تشققات' });
  assert.ok(lib.total > 0);
  const [n3] = await e.ref('n3');
  const up = await e.tool('update_notes', { report_id: 'rep1', notes: [{ ...n3, library_title: lib.notes[0].library_title }] });
  assert.equal(up.saved, true, up.error);
  let d = await get(D('n3'));
  assert.equal(d.title, lib.notes[0].library_title);
  assert.equal(d.description, lib.notes[0].description);
  assert.ok(d.aiEditedAt);
  assert.match((await e.tool('update_notes', { report_id: 'rep1', notes: [{ ...n3, title: 'قديم' }] })).error, /تغيّر/, 'stale version');
  const [n1] = await e.ref('n1');
  await e.tool('update_notes', { report_id: 'rep1', notes: [{ ...n1, title: 'عنوان' }] });
  assert.equal((await get(D('n1'))).approved, false, 'needs the engineer again');
  await e.tool('undo_last_change', { report_id: 'rep1' });
  d = await get(D('n1'));
  assert.deepEqual([d.title, d.approved, d.aiEditedAt], ['تشققات في الجدار', true, undefined]);
  // The engineer edits after the assistant: his words stay
  await put(D('n3'), { ...(await get(D('n3'))), title: 'كلام المهندس' }, Date.now());
  assert.match((await e.tool('undo_last_change', { report_id: 'rep1' })).error, /بعد هذا التعديل/);
  assert.equal((await get(D('n3'))).title, 'كلام المهندس');
  assert.match((await e.tool('remove_from_report', { report_id: 'rep1', notes: await e.ref('n3') })).error, /قبل لحظات/);
  assert.match((await e.tool('update_notes', { report_id: 'rep1', notes: [{ ...n1, approved: true }] })).error, /غير معروف/, 'no way to approve');
});

test('the library is in the engineer\'s own wording, and only his', async () => {
  const e = await client('eng');
  const ready = (await e.tool('search_library', { query: 'تشققات' })).notes[0];
  const own = { workspaceId: 'ws1', component: ready.item, section: 'تشطيبات', actionType: 'لازم', findingType: 'عيب', shortTitle: '', sbcCode: '', recommendation: 'توصيتي' };
  await put('workspaces/ws1/phrasebook/lib_1', { ...own, libraryTitle: ready.library_title, hidden: false, title: 'شروخ بصياغتي', description: 'وصفي' });
  await put('workspaces/ws1/phrasebook/phr_1', { ...own, title: 'ملاحظة أضفتها', description: 'نصها' });
  assert.equal((await e.tool('search_library', { query: 'شروخ بصياغتي' })).notes[0].description, 'وصفي');
  assert.equal((await e.tool('search_library', { query: 'ملاحظة أضفتها' })).notes[0].item, ready.item);
  const b = await client('boss');
  assert.equal((await b.tool('search_library', { query: 'شروخ بصياغتي' })).notes?.length || 0, 0);
  assert.equal((await b.tool('search_library', { query: 'تشققات' })).notes[0].library_title, ready.library_title);
  await db.prepare("DELETE FROM docs WHERE col = 'phrasebook'").run();
});

test('merge, move, remove, arrange: nothing is lost and all can be undone', async () => {
  await seed();
  const e = await client('eng');
  const start = Object.fromEntries(await Promise.all(['n1', 'n2', 'n3'].map(async (n) => [n, await get(D(n))])));
  const m = await e.tool('merge_notes', { report_id: 'rep1', notes: await e.ref('n1', 'n2'), main_note_id: 'n1' });
  assert.equal(m.saved, true, m.error);
  let d = await get(D('n1'));
  assert.deepEqual(d.photos.map((p) => p.id), ['p1', 'p2']);
  assert.equal(d.locations.length, 2);
  assert.equal(await get(D('n2')), null);
  const mv = await e.tool('move_photos', { report_id: 'rep1', photos: [{ note_id: 'n3', photo_id: 'p4' }], to_note_id: 'new', title: 'عيب آخر' });
  assert.equal(mv.saved, true, mv.error);
  d = await get(D(mv.target_note_id));
  assert.deepEqual([d.title, d.photos[0].id, d.reportId, d.workspaceId, d.approved], ['عيب آخر', 'p4', 'rep1', 'ws1', false]);
  const rm = await e.tool('remove_from_report', { report_id: 'rep1', photos: [{ note_id: 'n1', photo_id: 'p2' }] });
  assert.equal(rm.saved, true, rm.error);
  assert.equal((await get('workspaces/ws1/reports/rep1')).photoTrash.length, 1);
  const order = (await e.notes()).map((n) => n.note_id);
  const ar = await e.tool('arrange_notes', { report_id: 'rep1', note_ids: [...order].reverse() });
  assert.equal(ar.saved, true, ar.error);
  assert.deepEqual((await e.notes()).map((n) => n.note_id), [...order].reverse());
  for (let i = 0; i < 4; i++) assert.ok((await e.tool('undo_last_change', { report_id: 'rep1' })).undone);
  const clean = ({ updatedAt, createdAt, ...x }) => x;
  for (const n of ['n1', 'n2', 'n3']) assert.deepEqual(clean(await get(D(n))), start[n]);
  assert.equal((await e.notes()).length, 3);
  assert.ok(!(await get('workspaces/ws1/reports/rep1')).photoTrash?.length);
  // A photo still on the phone stays where it is
  await put(D('n3'), { ...start.n3, photos: [{ ...photo('p3'), syncState: 'pending' }] });
  assert.match((await e.tool('remove_from_report', { report_id: 'rep1', notes: await e.ref('n3') })).error, /لم يكتمل رفعها/);
});

test('issued reports stay as they are', async () => {
  const e = await client('eng');
  const v = (await e.tool('get_inspection', { report_id: 'issued' })).notes[0];
  const calls = {
    update_notes: { notes: [{ note_id: 'x1', version: v.version, title: 'y' }] },
    update_details: { city: 'y' },
    arrange_notes: { note_ids: ['x1'] },
    remove_from_report: { notes: [{ note_id: 'x1', version: v.version }] },
    finish_preparation: { summary: 'y' },
  };
  for (const [n, a] of Object.entries(calls)) assert.match((await e.tool(n, { report_id: 'issued', ...a })).error, /صادر/, n);
});

test('hand-over, and the engineer ends it', async () => {
  await seed();
  const e = await client('eng');
  assert.equal((await e.tool('update_details', { report_id: 'rep1', city: 'الرياض', area_sqm: 300 })).saved, true);
  const f = await e.tool('finish_preparation', { report_id: 'rep1', summary: 'تم', questions: [{ note_id: 'n3', text: 'ما العيب؟' }] });
  assert.equal(f.unwritten_left, 1);
  const r = await get('workspaces/ws1/reports/rep1');
  assert.deepEqual([r.city, r.areaSqm, r.aiReview.questions[0].noteId, r.status], ['الرياض', 300, 'n3', 'draft']);
  const app = await post('/api/ai/connections', {}, idToken('eng'));
  assert.equal(app.url, `${O}/mcp`);
  assert.equal(app.changes[0].reportTitle, 'فيلا eng');
  const mine = app.connections[0].id;
  assert.equal((await post('/api/ai/disconnect', { id: mine }, idToken('mate'))).status, 404);
  assert.equal((await post('/api/ai/undo', { id: app.changes[0].id }, idToken('mate'))).status, 409);
  assert.equal((await post('/api/ai/undo', { id: app.changes[0].id }, idToken('eng'))).status, 200);
  assert.equal((await get('workspaces/ws1/reports/rep1')).aiReview, undefined);
  for (const c of app.connections) await post('/api/ai/disconnect', { id: c.id }, idToken('eng'));
  const dead = await call('/mcp', { method: 'POST', headers: { authorization: `Bearer ${e.access_token}` }, body: '{}' });
  assert.equal(dead.status, 401);
  await dead.text();
});
