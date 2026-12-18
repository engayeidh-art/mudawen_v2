// مدوّن — photo & voice-note storage on Cloudflare R2.
//
// Why: photos used to live inside Firestore (≈700 KB per document), which used up
// the free Firestore quota every day. Now the bytes live in R2 and Firestore only
// keeps the text (the defect keeps `media://<id>` as before).
//
// Routes (same origin as the app, handled before the static assets):
//   PUT    /m/<workspaceId>/<reportId>/<mediaId>   upload (signed-in workspace member)
//   GET    /m/<workspaceId>/<reportId>/<mediaId>   read   (signed-in workspace member)
//   HEAD   /m/<workspaceId>/<reportId>/<mediaId>   exists? (signed-in workspace member)
//   GET    /m/pub/<verifyCode>/<mediaId>           read for the client report link (no sign-in,
//                                                  like publicReports in Firestore)
//
// Sign-in: the app sends its Firebase ID token (Authorization: Bearer …). The token is
// verified here against Google's public keys. Membership is read once from Firestore
// (workspaces/<id>.memberIds, with the user's own token so the same rules apply) and
// remembered for 6 hours, so viewing photos doesn't cost Firestore reads.
//
// R2 key: ws/<workspaceId>/rep/<reportId>/<mediaId>

const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const CODE_RE = /^[A-Za-z0-9_-]{6,40}$/;
const MAX_BYTES = 3 * 1024 * 1024;
const ALLOWED_TYPES = /^(image\/(webp|jpeg|jpg|png|gif|heic|heif)|audio\/(webm|ogg|mp4|mpeg|aac|x-m4a))(;.*)?$/i;
const MEMBER_TTL_S = 6 * 60 * 60;
const PUBLIC_REPORT_TTL_S = 24 * 60 * 60;
const ADMIN_EMAILS = ['eng.ayeidh@gmail.com'];

function json(status, body, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(extraHeaders || {}) },
  });
}

function b64urlToBytes(s) {
  const pad = s.length % 4 === 2 ? '==' : s.length % 4 === 3 ? '=' : '';
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlToJson(s) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

// ---- Firebase ID token verification ---------------------------------------

let jwksMemo = null; // { keys: Map<kid, CryptoKey>, until: ms }

async function getSigningKey(kid, env, fetchImpl) {
  const now = Date.now();
  if (!jwksMemo || jwksMemo.until < now || !jwksMemo.keys.has(kid)) {
    const res = await fetchImpl(env.JWKS_URL || JWKS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
    if (!res.ok) throw new Error('jwks fetch ' + res.status);
    const body = await res.json();
    const keys = new Map();
    for (const jwk of body.keys || []) {
      if (!jwk.kid) continue;
      keys.set(
        jwk.kid,
        await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
      );
    }
    const m = /max-age=(\d+)/.exec(res.headers.get('cache-control') || '');
    jwksMemo = { keys, until: now + Math.min(6 * 3600, m ? Number(m[1]) : 3600) * 1000 };
  }
  return jwksMemo.keys.get(kid) || null;
}

/** Returns the verified token claims, or null. */
export async function verifyFirebaseIdToken(token, env, fetchImpl = fetch) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = b64urlToJson(parts[0]);
    claims = b64urlToJson(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;
  const projectId = env.FIREBASE_PROJECT_ID;
  const nowS = Math.floor(Date.now() / 1000);
  if (claims.aud !== projectId) return null;
  if (claims.iss !== 'https://securetoken.google.com/' + projectId) return null;
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128) return null;
  if (typeof claims.exp !== 'number' || claims.exp <= nowS) return null;
  if (typeof claims.iat !== 'number' || claims.iat > nowS + 300) return null;
  if (typeof claims.auth_time === 'number' && claims.auth_time > nowS + 300) return null;
  const key = await getSigningKey(header.kid, env, fetchImpl);
  if (!key) return null;
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlToBytes(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  return ok ? claims : null;
}

// ---- Firestore lookups (cached) -------------------------------------------

function firestoreDocUrl(env, path) {
  return (
    'https://firestore.googleapis.com/v1/projects/' +
    encodeURIComponent(env.FIREBASE_PROJECT_ID) +
    '/databases/' +
    encodeURIComponent(env.FIRESTORE_DATABASE_ID || '(default)') +
    '/documents/' +
    path
  );
}

function cacheKey(kind, a, b) {
  return new Request('https://mudawen-media.internal/' + kind + '/' + encodeURIComponent(a) + '/' + encodeURIComponent(b || ''));
}

async function cacheGet(cache, key) {
  if (!cache) return null;
  try {
    const hit = await cache.match(key);
    return hit ? await hit.json() : null;
  } catch {
    return null;
  }
}

async function cachePut(cache, key, value, ttlS) {
  if (!cache) return;
  try {
    await cache.put(
      key,
      new Response(JSON.stringify(value), {
        headers: { 'content-type': 'application/json', 'cache-control': 'max-age=' + ttlS },
      })
    );
  } catch {
    // cache is best-effort
  }
}

/**
 * 'member' | 'denied' | 'unavailable'. Reads workspaces/<ws> with the user's own token
 * (so Firestore's own rules decide) and remembers a yes for 6 hours.
 */
async function checkMembership(claims, token, workspaceId, env, ctx, deps) {
  if (claims.email_verified === true && ADMIN_EMAILS.includes(String(claims.email || '').toLowerCase())) {
    return 'member';
  }
  const key = cacheKey('member', claims.sub, workspaceId);
  const hit = await cacheGet(deps.cache, key);
  if (hit && hit.member === true) return 'member';

  let res;
  try {
    res = await deps.fetch(
      firestoreDocUrl(env, 'workspaces/' + encodeURIComponent(workspaceId)) + '?mask.fieldPaths=memberIds',
      { headers: { authorization: 'Bearer ' + token } }
    );
  } catch {
    return 'unavailable';
  }
  if (res.status === 403 || res.status === 404) return 'denied';
  if (!res.ok) return 'unavailable'; // 429 quota, 5xx …
  let body;
  try {
    body = await res.json();
  } catch {
    return 'unavailable';
  }
  const values = body?.fields?.memberIds?.arrayValue?.values || [];
  const member = values.some((v) => v && v.stringValue === claims.sub);
  if (!member) return 'denied';
  const put = cachePut(deps.cache, key, { member: true }, MEMBER_TTL_S);
  if (ctx && ctx.waitUntil) ctx.waitUntil(put);
  else await put;
  return 'member';
}

/** { workspaceId, reportId } of a published client report, or null. Public read, cached a day. */
async function lookupPublicReport(code, env, ctx, deps) {
  const key = cacheKey('pub', code);
  const hit = await cacheGet(deps.cache, key);
  if (hit && hit.workspaceId && hit.reportId) return hit;
  let res;
  try {
    res = await deps.fetch(
      firestoreDocUrl(env, 'publicReports/' + encodeURIComponent(code)) +
        '?mask.fieldPaths=workspaceId&mask.fieldPaths=reportId'
    );
  } catch {
    return { unavailable: true };
  }
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) return { unavailable: true };
  const body = await res.json().catch(() => null);
  const workspaceId = body?.fields?.workspaceId?.stringValue;
  const reportId = body?.fields?.reportId?.stringValue;
  if (!workspaceId || !reportId || !ID_RE.test(workspaceId) || !ID_RE.test(reportId)) return null;
  const value = { workspaceId, reportId };
  const put = cachePut(deps.cache, key, value, PUBLIC_REPORT_TTL_S);
  if (ctx && ctx.waitUntil) ctx.waitUntil(put);
  else await put;
  return value;
}

// ---- Handler ----------------------------------------------------------------

export function isMediaPath(pathname) {
  return pathname === '/m' || pathname.startsWith('/m/');
}

function objectResponse(obj, method, cacheControl) {
  const headers = new Headers();
  headers.set('content-type', obj.httpMetadata?.contentType || 'application/octet-stream');
  headers.set('cache-control', cacheControl);
  headers.set('etag', obj.httpEtag);
  headers.set('x-content-type-options', 'nosniff');
  if (typeof obj.size === 'number') {
    headers.set('content-length', String(obj.size));
    headers.set('x-media-size', String(obj.size));
  }
  return new Response(method === 'HEAD' ? null : obj.body, { status: 200, headers });
}

export async function handleMedia(req, env, ctx, deps = {}) {
  const d = {
    fetch: deps.fetch || fetch,
    cache: deps.cache !== undefined ? deps.cache : typeof caches !== 'undefined' ? caches.default : null,
  };
  if (!env.MEDIA) return json(503, { ok: false, error: 'storage_not_configured' });
  const u = new URL(req.url);
  const seg = u.pathname.split('/').slice(2); // after "/m"
  const method = req.method.toUpperCase();

  // Public client-report photos: /m/pub/<code>/<mediaId>
  if (seg[0] === 'pub') {
    if (seg.length !== 3 || !CODE_RE.test(seg[1]) || !ID_RE.test(seg[2])) return json(404, { ok: false, error: 'not_found' });
    if (method !== 'GET' && method !== 'HEAD') return json(405, { ok: false, error: 'method' });
    const edge = d.cache;
    const edgeKey = new Request(u.origin + u.pathname, { method: 'GET' });
    if (edge && method === 'GET') {
      const hit = await edge.match(edgeKey).catch(() => null);
      if (hit) return hit;
    }
    const pub = await lookupPublicReport(seg[1], env, ctx, d);
    if (pub && pub.unavailable) return json(503, { ok: false, error: 'unavailable' });
    if (!pub) return json(404, { ok: false, error: 'not_found' });
    const obj = await env.MEDIA.get('ws/' + pub.workspaceId + '/rep/' + pub.reportId + '/' + seg[2]);
    if (!obj) return json(404, { ok: false, error: 'not_found' });
    const res = objectResponse(obj, method, 'public, max-age=86400');
    if (edge && method === 'GET') {
      const toCache = res.clone();
      const p = edge.put(edgeKey, toCache).catch(() => {});
      if (ctx && ctx.waitUntil) ctx.waitUntil(p);
    }
    return res;
  }

  // Private: /m/<ws>/<rep>/<mediaId>
  if (seg.length !== 3 || !seg.every((s) => ID_RE.test(s))) return json(404, { ok: false, error: 'not_found' });
  const [workspaceId, reportId, mediaId] = seg;
  if (!['GET', 'HEAD', 'PUT'].includes(method)) return json(405, { ok: false, error: 'method' });

  const auth = req.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  let claims = null;
  try {
    claims = await verifyFirebaseIdToken(token, env, d.fetch);
  } catch {
    return json(503, { ok: false, error: 'unavailable' });
  }
  if (!claims) return json(401, { ok: false, error: 'sign_in' });
  if (method === 'PUT' && claims.email_verified !== true) return json(403, { ok: false, error: 'email_not_verified' });

  const membership = await checkMembership(claims, token, workspaceId, env, ctx, d);
  if (membership === 'unavailable') return json(503, { ok: false, error: 'unavailable' }, { 'retry-after': '60' });
  if (membership !== 'member') return json(403, { ok: false, error: 'not_member' });

  const key = 'ws/' + workspaceId + '/rep/' + reportId + '/' + mediaId;

  if (method === 'PUT') {
    const type = (req.headers.get('content-type') || '').trim();
    if (!ALLOWED_TYPES.test(type)) return json(415, { ok: false, error: 'type' });
    const len = Number(req.headers.get('content-length') || '0');
    if (len > MAX_BYTES) return json(413, { ok: false, error: 'too_large' });
    const bytes = await req.arrayBuffer();
    if (bytes.byteLength === 0) return json(400, { ok: false, error: 'empty' });
    if (bytes.byteLength > MAX_BYTES) return json(413, { ok: false, error: 'too_large' });
    // Same id uploaded twice (retry after a lost reply): keep the first copy.
    const existing = await env.MEDIA.head(key);
    if (!existing) {
      const fileName = (u.searchParams.get('name') || '').slice(0, 160);
      await env.MEDIA.put(key, bytes, {
        httpMetadata: { contentType: type.split(';')[0] },
        customMetadata: { uid: claims.sub, workspaceId, reportId, fileName },
      });
    }
    return json(200, { ok: true, key, url: 'media://' + mediaId, existed: Boolean(existing) });
  }

  if (method === 'HEAD') {
    const obj = await env.MEDIA.head(key);
    if (!obj) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
    return objectResponse(obj, 'HEAD', 'private, no-store');
  }

  const obj = await env.MEDIA.get(key);
  if (!obj) return json(404, { ok: false, error: 'not_found' });
  // Ids never change (a rotated photo gets a new id), so the browser may keep it.
  return objectResponse(obj, 'GET', 'private, max-age=31536000, immutable');
}
