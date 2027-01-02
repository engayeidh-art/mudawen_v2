// مدوّن — «صفحة المهندس»: a public page that introduces the engineer, part of «محترف».
//
//   GET  /e/<name>                the page (plain HTML, no sign-in)
//   GET  /e/<name>/photo          his picture or logo
//   GET  /e/<name>/<photoId>      a photo of the sample report
//   POST /api/page/mine           his page, and the issued reports he can show a sample of
//   POST /api/page/sample         the findings of one of them
//   POST /api/page/save
//   POST /api/page/of-report      the page to link from a client's report (no sign-in)
//
// Kept in `docs`, where the generic database routes refuse both paths:
//   users/<uid>/page/main         the page, so it goes with the account
//   engineerSlugs/<name>          { uid }: who has the name. A name that was published stays his and redirects.
// The sample is a copy of what he picked, without anything about the client. Its photos are copies too, kept
// under the report's own folder so they go when the report is deleted for good.
import { PAGE_LIMITS, SLUG_RE, renderEngineerPage, renderMissingPage, whatsappDigits } from '../src/lib/engineerPageHtml.ts';
import { accountPlan } from '../src/lib/planRules.ts';
import { getDefectPhotos } from '../src/lib/defectPhotos.ts';
import { getDefectActionType, getDefectSection, sectionLabel } from '../src/data/notesLibraryV5.ts';
import { loadPhoto } from './aiPhotos.ts';
import { loadCatalog } from './plans.js';
import { extractAuth, json } from './api.js';

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const CODE_RE = /^[A-Za-z0-9_-]{6,40}$/;
const IMAGE_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/;
const MAX_IMAGE_CHARS = 300000;
const MAX_BODY = 1024 * 1024;
const MAX_NAMES = 5;
const RESERVED = new Set(
  'admin administrator api app apps billing contact demo desk ai engineer engineers help home info login mail mcp mudawen mudawwin official photo pricing privacy refund report reports security settings staff support team terms verify www'.split(' ')
);

export const isEngineerPagePath = (p) => p.startsWith('/e/') || p.startsWith('/api/page/');

const fail = (status, error, code) => json(status, { ok: false, error, ...(code ? { code } : {}) });
const text = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);

async function getDoc(db, path) {
  const row = await db.prepare('SELECT data FROM docs WHERE path = ?').bind(path).first();
  return row ? JSON.parse(row.data) : null;
}

const pagePath = (uid) => `users/${uid}/page/main`;
const isPro = (ws, catalog) => !catalog.live || accountPlan(ws, catalog, Date.now()).tier === 'pro';
const isOpenReport = (r) => Boolean(r?.creditConsumed && r.verifyCode && !r.withdrawnAt && !r.trashedAt);

async function ownerInfo(db, uid, user, wsId, ws) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM docs WHERE parent = ? AND col = 'reports' AND json_extract(data, '$.createdByUid') = ?
       AND json_extract(data, '$.creditConsumed') = 1 AND COALESCE(json_extract(data, '$.withdrawnAt'), '') = ''
       AND COALESCE(json_extract(data, '$.trashedAt'), '') = ''`
    )
    .bind(`workspaces/${wsId}`, uid)
    .first();
  return {
    fullName: user.fullName || '',
    specialty: user.specialty || '',
    companyName: ws.companyName || '',
    sceNumber: user.sceNumber || '',
    issuedCount: row?.n || 0,
  };
}

/** The page people may see now, or null: published, still a member, and «محترف» not ended. */
async function openPage(db, uid) {
  const page = await getDoc(db, pagePath(uid));
  if (!page?.published) return null;
  const [user, ws, catalog] = await Promise.all([getDoc(db, `users/${uid}`), getDoc(db, `workspaces/${page.workspaceId}`), loadCatalog(db)]);
  if (!user || !ws?.memberIds?.includes(uid) || !isPro(ws, catalog)) return null;
  // The report was withdrawn or deleted after it was picked: its sample goes with it
  if (page.sample && !isOpenReport(await getDoc(db, `workspaces/${page.workspaceId}/reports/${page.sample.reportId}`))) page.sample = null;
  return { page, user, ws };
}

// ---- What people open ---------------------------------------------------------

const html = (status, body) =>
  new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'content-security-policy':
        "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });

const image = (body, type) =>
  new Response(body, { headers: { 'content-type': type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } });

async function servePage(req, env, u) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const [rawName, file, ...rest] = u.pathname.slice(3).replace(/\/$/, '').split('/');
  const name = rawName.toLowerCase();
  const uid = SLUG_RE.test(name) && !rest.length ? (await getDoc(env.DB, `engineerSlugs/${name}`))?.uid : null;
  const open = uid ? await openPage(env.DB, uid) : null;
  if (!open) return html(404, renderMissingPage());
  const { page, user, ws } = open;

  if (file === 'photo') {
    const m = IMAGE_RE.exec(page.imageDataUrl || '');
    return m ? image(Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)), m[1]) : html(404, renderMissingPage());
  }
  if (file) {
    const shown = page.sample?.items.some((i) => i.photoId === file);
    const obj = shown ? await env.MEDIA?.get(`ws/${page.workspaceId}/rep/${page.sample.reportId}/${file}`) : null;
    return obj ? image(obj.body, obj.httpMetadata?.contentType || 'image/jpeg') : html(404, renderMissingPage());
  }
  const address = `${u.origin}/e/${page.slug}`;
  if (rawName !== page.slug) return Response.redirect(address, 302);
  return html(
    200,
    renderEngineerPage(page, await ownerInfo(env.DB, uid, user, page.workspaceId, ws), {
      page: address,
      image: page.imageDataUrl ? `/e/${page.slug}/photo?v=${page.updatedAt}` : '',
      photo: (i) => `/e/${page.slug}/${i.photoId}`,
    })
  );
}

// ---- The sample report --------------------------------------------------------

const digits = (v) => String(v || '').replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/\D/g, '');

/** Whether the engineer's own words in a finding name the client, his phone or the deed. */
function namesClient(words, report) {
  const name = text(report.clientName, 200).replace(/\s+/g, ' ');
  const two = name.split(' ').slice(0, 2).join(' ');
  const flat = words.replace(/\s+/g, ' ');
  if (two.length >= 5 && flat.includes(two)) return true;
  const nums = digits(words);
  return [digits(report.clientPhone).slice(-9), digits(report.deedNumber)].some((n) => n.length >= 6 && nums.includes(n));
}

/** Findings as they were issued to the client, without the ones that mention him. */
async function sampleChoices(db, report) {
  const pub = await getDoc(db, `publicReports/${report.verifyCode}`);
  if (!pub || pub.isValid === false) return { total: 0, rows: [] };
  const res = await db
    .prepare("SELECT id, data FROM docs WHERE parent = ? AND col = 'defects'")
    .bind(`publicReports/${report.verifyCode}`)
    .all();
  const rows = res.results
    .map((r) => ({ ...JSON.parse(r.data), id: r.id }))
    .sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0))
    .filter((d) => d.title && !namesClient([d.title, d.description, d.recommendation].join(' \n '), report))
    .map((defect) => ({
      defect,
      photo: getDefectPhotos(defect)[0] || null,
      item: {
        defectId: defect.id,
        title: text(defect.title, 200),
        section: sectionLabel(getDefectSection(defect)),
        actionType: getDefectActionType(defect),
        description: text(defect.description, 800),
        recommendation: text(defect.recommendation, 800),
      },
    }));
  return { total: res.results.length, rows };
}

/** Copies the picked findings and their first photo. Photos already copied for the same finding are used again. */
async function buildSample(env, wsId, input, old, added) {
  const reportId = String(input?.reportId || '');
  const ids = Array.isArray(input?.defectIds) ? [...new Set(input.defectIds.map(String))].slice(0, PAGE_LIMITS.sample) : [];
  if (!ID_RE.test(reportId) || !ids.length) return null;
  const report = await getDoc(env.DB, `workspaces/${wsId}/reports/${reportId}`);
  if (!isOpenReport(report)) throw new Error('التقرير المختار كنموذج لم يعد صادرًا. اختر تقريرًا آخر.');
  const { total, rows } = await sampleChoices(env.DB, report);
  const items = [];
  for (const id of ids) {
    const row = rows.find((r) => r.item.defectId === id);
    if (!row) continue;
    const from = row.photo?.id || '';
    const before = old?.reportId === reportId ? old.items.find((i) => i.defectId === id && i.from === from) : null;
    let photoId = before?.photoId || '';
    if (from && !photoId) {
      const jpg = await loadPhoto(env, { ...row.defect, workspaceId: wsId, reportId }, row.photo, 'large');
      if (!jpg) throw new Error(`صورة «${row.item.title}» لم تُرفع بعد. انتظر اكتمال الرفع أو اختر ملاحظة أخرى.`);
      photoId = `page_${crypto.randomUUID().replaceAll('-', '')}`;
      const key = `ws/${wsId}/rep/${reportId}/${photoId}`;
      await env.MEDIA.put(key, Uint8Array.from(atob(jpg.data), (c) => c.charCodeAt(0)), { httpMetadata: { contentType: jpg.mimeType } });
      added.push(key);
    }
    items.push({ ...row.item, photoId, from });
  }
  if (!items.length) return null;
  return { reportId, propertyType: text(report.propertyType, 60), city: text(report.city, 60), total, items };
}

// ---- The engineer's side ------------------------------------------------------

async function myPage(db, uid, user, wsId, ws) {
  const [page, owner, res] = await Promise.all([
    getDoc(db, pagePath(uid)),
    ownerInfo(db, uid, user, wsId, ws),
    db
      .prepare(
        `SELECT id, data FROM docs WHERE parent = ? AND col = 'reports' AND json_extract(data, '$.creditConsumed') = 1
         ORDER BY json_extract(data, '$.firstIssuedAt') DESC LIMIT 60`
      )
      .bind(`workspaces/${wsId}`)
      .all(),
  ]);
  const reports = res.results
    .map((r) => ({ ...JSON.parse(r.data), id: r.id }))
    .filter((r) => r.createdByUid === uid && isOpenReport(r))
    .map((r) => ({ id: r.id, title: r.title || '', city: r.city || '', issuedAt: String(r.firstIssuedAt || '').slice(0, 10) }));
  // A page that belongs to another workspace of his keeps its words, not its sample
  if (page?.sample && (page.workspaceId !== wsId || !reports.some((r) => r.id === page.sample.reportId))) page.sample = null;
  return { ok: true, page, owner, reports };
}

async function savePage(env, body, uid, user, wsId, ws) {
  const { DB: db } = env;
  const slug = text(body.slug, 40).toLowerCase();
  if (!SLUG_RE.test(slug)) return fail(400, 'اسم الرابط من 3 إلى 30 خانة: حروف إنجليزية صغيرة وأرقام وشرطة.', 'slug');
  if (RESERVED.has(slug)) return fail(409, 'هذا الاسم محجوز. اختر اسمًا آخر.', 'slug');
  const imageDataUrl = String(body.imageDataUrl || '');
  if (imageDataUrl && (imageDataUrl.length > MAX_IMAGE_CHARS || !IMAGE_RE.test(imageDataUrl))) return fail(400, 'الصورة غير صالحة أو كبيرة. جرّب صورة أخرى.');
  const show = Object.fromEntries(['sce', 'count', 'whatsapp', 'inReports'].map((k) => [k, body.show?.[k] === true]));
  const whatsapp = text(body.whatsapp, 20);
  if (show.whatsapp && !whatsappDigits(whatsapp)) return fail(400, 'رقم الواتساب غير صحيح.', 'whatsapp');

  const old = await getDoc(db, pagePath(uid));
  const taken = await getDoc(db, `engineerSlugs/${slug}`);
  if (taken && taken.uid !== uid && (await getDoc(db, pagePath(taken.uid)))) return fail(409, 'هذا الاسم مستخدم. اختر اسمًا آخر.', 'slug');
  if (taken?.uid !== uid) {
    const mine = await db.prepare("SELECT COUNT(*) AS n FROM docs WHERE parent = '' AND col = 'engineerSlugs' AND json_extract(data, '$.uid') = ?").bind(uid).first();
    if (mine.n >= MAX_NAMES) return fail(409, 'غيّرت اسم الرابط عدة مرات. استخدم أحد أسمائك السابقة.', 'slug');
  }

  const now = Date.now();
  const added = [];
  const oldSample = old?.workspaceId === wsId ? old.sample : null;
  const drop = (keys) => (keys.length ? env.MEDIA.delete(keys) : null);
  let sample;
  try {
    sample = await buildSample(env, wsId, body.sample, oldSample, added);
  } catch (err) {
    await drop(added);
    if (/[\u0600-\u06FF]/.test(err?.message)) return fail(409, err.message, 'sample');
    throw err;
  }
  const published = body.published === true;
  const page = {
    slug,
    published,
    everPublished: published || old?.everPublished === true,
    workspaceId: wsId,
    imageKind: body.imageKind === 'logo' ? 'logo' : 'photo',
    imageDataUrl,
    bio: text(body.bio, PAGE_LIMITS.bio),
    city: text(body.city, PAGE_LIMITS.city),
    services: (Array.isArray(body.services) ? body.services : []).map((x) => text(x, PAGE_LIMITS.service)).filter(Boolean).slice(0, PAGE_LIMITS.services),
    whatsapp,
    show,
    sample,
    createdAt: old?.createdAt || now,
    updatedAt: now,
  };

  const stmts = [
    // Taken over only from an account that is gone
    db
      .prepare(
        `INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at) VALUES (?, '', 'engineerSlugs', ?, NULL, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
         WHERE NOT EXISTS (SELECT 1 FROM docs p WHERE p.path = 'users/' || json_extract(docs.data, '$.uid') || '/page/main')`
      )
      .bind(`engineerSlugs/${slug}`, slug, JSON.stringify({ uid }), now, now),
    // Two people asking for one name at once: only who got it saves
    db
      .prepare(
        `INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at)
         SELECT ?, ?, 'page', 'main', NULL, ?, ?, ? WHERE EXISTS (SELECT 1 FROM docs WHERE path = ? AND json_extract(data, '$.uid') = ?)
         ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
      )
      .bind(pagePath(uid), `users/${uid}`, JSON.stringify(page), page.createdAt, now, `engineerSlugs/${slug}`, uid),
  ];
  // Nobody has seen the old name yet: it is free again
  if (old && old.slug !== slug && !old.everPublished) {
    stmts.push(db.prepare("DELETE FROM docs WHERE path = ? AND json_extract(data, '$.uid') = ?").bind(`engineerSlugs/${old.slug}`, uid));
  }
  const res = await db.batch(stmts);
  if (!(res[1].meta?.changes > 0)) {
    await drop(added);
    return fail(409, 'هذا الاسم مستخدم. اختر اسمًا آخر.', 'slug');
  }
  if (old?.sample) {
    const kept = new Set(sample?.items.map((i) => i.photoId));
    await drop(
      old.sample.items.filter((i) => i.photoId && !kept.has(i.photoId)).map((i) => `ws/${old.workspaceId}/rep/${old.sample.reportId}/${i.photoId}`)
    );
  }
  return json(200, await myPage(db, uid, user, wsId, ws));
}

/** The address to put in a client's report: only while the page is open and the engineer wants it there. */
async function pageOfReport(db, code) {
  const pub = CODE_RE.test(code) ? await getDoc(db, `publicReports/${code}`) : null;
  if (!pub || pub.isValid === false) return null;
  const report = await getDoc(db, `workspaces/${pub.workspaceId}/reports/${pub.reportId}`);
  const open = report?.createdByUid ? await openPage(db, report.createdByUid) : null;
  return open?.page.show.inReports ? open.page.slug : null;
}

async function handlePageApi(req, env, pathname) {
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  const raw = await req.text();
  if (raw.length > MAX_BODY) return fail(413, 'payload_too_large');
  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    body = null;
  }
  if (!body || typeof body !== 'object') return fail(400, 'invalid_json');

  if (pathname === '/api/page/of-report') return json(200, { ok: true, slug: await pageOfReport(env.DB, String(body.code || '')) });

  const { auth, error } = await extractAuth(req, env);
  if (error) return fail(503, error);
  if (!auth?.emailVerified) return fail(401, 'sign_in');
  const wsId = String(body.workspaceId || '');
  if (!ID_RE.test(wsId)) return fail(400, 'invalid_ids');
  const [user, ws, catalog] = await Promise.all([getDoc(env.DB, `users/${auth.uid}`), getDoc(env.DB, `workspaces/${wsId}`), loadCatalog(env.DB)]);
  if (!user || !ws?.memberIds?.includes(auth.uid)) return fail(403, 'Missing or insufficient permissions.');
  if (!isPro(ws, catalog)) return fail(402, 'صفحة المهندس في باقة «محترف».', 'pro_only');

  if (pathname === '/api/page/mine') return json(200, await myPage(env.DB, auth.uid, user, wsId, ws));
  if (pathname === '/api/page/save') return savePage(env, body, auth.uid, user, wsId, ws);
  if (pathname === '/api/page/sample') {
    const report = ID_RE.test(String(body.reportId)) ? await getDoc(env.DB, `workspaces/${wsId}/reports/${body.reportId}`) : null;
    if (!isOpenReport(report)) return fail(404, 'التقرير غير متاح.');
    const { total, rows } = await sampleChoices(env.DB, report);
    return json(200, {
      ok: true,
      total,
      propertyType: text(report.propertyType, 60),
      city: text(report.city, 60),
      items: rows.map((r) => ({ ...r.item, photoId: r.photo?.id || '', photoUrl: r.photo?.url || '' })),
    });
  }
  return fail(404, 'not_found');
}

export async function handleEngineerPage(req, env) {
  const u = new URL(req.url);
  const api = u.pathname.startsWith('/api/');
  if (!env.DB) return api ? fail(503, 'database_not_configured') : html(503, renderMissingPage());
  try {
    return api ? await handlePageApi(req, env, u.pathname) : await servePage(req, env, u);
  } catch (err) {
    console.error('Engineer page error on', u.pathname, err);
    return api ? fail(500, 'internal_error') : html(500, renderMissingPage());
  }
}
