// مدوّن — Cloudflare Worker in front of the built app (dist/ static assets).
// - /__/auth/* and /__/firebase/* go to the Firebase project's auth helper, so
//   Google sign-in runs on our own domain.
// - /.well-known/assetlinks.json for the Android app (TWA).
// - Old Mudawen paths (/api, /r/..., ?verify=) still go to the old worker.
// - /m/* photos and voice notes on R2 (worker/media.js).
// - /mcp, /api/oauth/*, /api/ai/*: the engineer's own AI assistant (worker/aiMcp.ts, worker/aiAuth.js).
// - /e/<name>, /api/page/*: the engineer's public page (worker/engineerPage.js).
// Everything else is served from the static build (SPA fallback to index.html).
import { handleApi, isApiPath } from './api.js';
import { handleMedia, isMediaPath } from './media.js';
import { handleAi, isAiPath } from './aiAuth.js';
import { handleMcp } from './aiMcp.ts';
import { handleEngineerPage, isEngineerPagePath } from './engineerPage.js';
const ASSETLINKS = '[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"android_app","package_name":"app.mudawen","sha256_cert_fingerprints":["4D:75:43:E9:1E:D4:84:02:63:1E:C4:E6:7B:54:96:33:7A:FF:C6:21:FD:E2:F5:0B:DB:E2:C6:7C:B5:EA:9A:16","6D:D4:FD:7C:C5:A7:D2:E5:A3:81:A4:89:F3:91:46:4C:47:D5:C0:0B:0F:BF:5F:E1:19:C8:DB:D3:9E:5E:5B:39"]}}]';

function toOld(u) {
  return u.pathname === '/api' || u.pathname.startsWith('/api/') || u.pathname.startsWith('/r/') || u.searchParams.has('verify');
}

async function proxyFirebase(req, u, fbHost) {
  const host = u.host;
  const target = new URL(u.pathname + u.search, 'https://' + fbHost);
  const h = new Headers(req.headers);
  h.delete('host');
  h.set('x-forwarded-host', host);
  const r = await fetch(target.toString(), {
    method: req.method,
    headers: h,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body,
    redirect: 'manual',
  });
  const out = new Response(r.body, r);
  const loc = out.headers.get('location');
  if (loc) out.headers.set('location', loc.replace('https://' + fbHost, 'https://' + host));
  return out;
}

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    if (u.pathname === '/.well-known/assetlinks.json') {
      return new Response(ASSETLINKS, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
    }
    if (u.pathname.startsWith('/__/auth/') || u.pathname.startsWith('/__/firebase/')) {
      return proxyFirebase(req, u, env.FIREBASE_AUTH_HOST);
    }
    if (isMediaPath(u.pathname)) return handleMedia(req, env, ctx);
    if (u.pathname === '/mcp') return handleMcp(req, env);
    if (isAiPath(u.pathname)) return handleAi(req, env);
    if (isEngineerPagePath(u.pathname)) return handleEngineerPage(req, env);
    if (isApiPath(u.pathname)) return handleApi(req, env, ctx);
    if (env.OLD && toOld(u)) return env.OLD.fetch(req);
    const res = await env.ASSETS.fetch(req);
    // While a deploy is spreading, an app file may not exist here yet. Answering with index.html (200) made
    // browsers keep that page as the app's code: a white page on every visit. Say "not found" instead.
    if (u.pathname.startsWith('/assets/') && (res.headers.get('content-type') || '').includes('text/html')) {
      return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
    }
    return res;
  },
};
