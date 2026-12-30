// مدوّن — «ربط الذكاء الاصطناعي»: how an engineer's own AI assistant (Claude, ChatGPT…) signs in to his account.
//
// OAuth 2.1 as the MCP authorization spec asks for: discovery, client registration, code + PKCE, rotating refresh
// tokens. The engineer approves on our own page (src/connect/ConnectApp.tsx) with his usual Google sign-in.
//
//   GET  /.well-known/oauth-protected-resource[/mcp]   GET /.well-known/oauth-authorization-server[/…]
//   POST /api/oauth/register   GET /api/oauth/authorize (the approval page)   POST /api/oauth/token
//   POST /api/ai/request | decide | connections | disconnect | undo   (the app, with the Firebase token)
//
// A connection only ever acts as its own engineer (see aiMcp.ts). Being a platform admin gives it nothing.

import { extractAuth, json } from './api.js';
import { AiError, listChanges, undoChange } from './aiStore.js';

const CODE_MS = 5 * 60000;
const ACCESS_MS = 3600000;
const REFRESH_MS = 60 * 86400000;
const REFRESH_GRACE_MS = 60000; // a lost reply is retried with the same refresh token
const MAX_CONNECTIONS = 20;

// Only these may receive a sign-in code, so nobody can send an engineer a link that connects a stranger's program.
const REDIRECTS = [
  { name: 'Claude', test: (u) => /^https:\/\/claude\.(ai|com)\/api\/mcp\/auth_callback$/.test(u) },
  {
    name: 'ChatGPT',
    test: (u) => /^https:\/\/chatgpt\.com\/(connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]+)$/.test(u),
  },
  { name: '', test: (u) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/[^\s#]*$/.test(u) },
];
const allowedRedirect = (u) => (typeof u === 'string' && u.length <= 300 ? REDIRECTS.find((r) => r.test(u)) : undefined);
const withoutPort = (u) => u.replace(/^(http:\/\/(?:localhost|127\.0\.0\.1)):\d+/, '$1');

/** The address the engineer sees. demo.mudawen.app is a front for a preview build and says so in this header. */
export function publicOrigin(req) {
  return req.headers.get('x-forwarded-host') === 'demo.mudawen.app' ? 'https://demo.mudawen.app' : new URL(req.url).origin;
}

export function isAiPath(p) {
  return (
    p.startsWith('/api/oauth/') ||
    p.startsWith('/api/ai/') ||
    p.startsWith('/.well-known/oauth-') ||
    p.startsWith('/.well-known/openid-configuration')
  );
}

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const newSecret = (prefix) => prefix + b64url(crypto.getRandomValues(new Uint8Array(32)));
async function sha256(text) {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text))));
}

// ---- Registration: the id itself holds what the program said about itself, so nothing is stored ----

const CLIENT = 'mdw1.';

function makeClientId(name, uris) {
  return CLIENT + b64url(enc.encode(JSON.stringify({ n: name, r: uris })));
}

function readClient(id) {
  if (typeof id !== 'string' || !id.startsWith(CLIENT) || id.length > 4000) return null;
  try {
    const bin = atob(id.slice(CLIENT.length).replace(/-/g, '+').replace(/_/g, '/'));
    const c = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
    if (!Array.isArray(c.r) || !c.r.length || !c.r.every(allowedRedirect)) return null;
    return { name: String(c.n || '').slice(0, 60), uris: c.r };
  } catch {
    return null;
  }
}

/** What an authorization request asks for; `error` when it must not be answered at all. */
function readRequest(p, origin) {
  const client = readClient(p.client_id);
  const redirect = typeof p.redirect_uri === 'string' ? p.redirect_uri : '';
  const known = allowedRedirect(redirect);
  if (!client || !known || !client.uris.some((u) => withoutPort(u) === withoutPort(redirect))) return { error: 'unknown_client' };
  const base = {
    clientId: p.client_id,
    redirect,
    state: typeof p.state === 'string' ? p.state.slice(0, 2000) : '',
    // The name of a known address is ours; a program on the engineer's own computer can only name itself
    name: known.name || client.name || 'برنامج على جهازك',
    host: new URL(redirect).hostname,
    local: !known.name,
  };
  if (p.response_type !== 'code') return { ...base, reject: 'unsupported_response_type' };
  if (p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge || '')) {
    return { ...base, reject: 'invalid_request' };
  }
  if (p.resource && String(p.resource).replace(/\/$/, '') !== origin + '/mcp') return { ...base, reject: 'invalid_target' };
  return { ...base, challenge: p.code_challenge };
}

function back(r, origin, extra) {
  const u = new URL(r.redirect);
  for (const [k, v] of Object.entries({ ...extra, ...(r.state ? { state: r.state } : {}), iss: origin })) u.searchParams.set(k, v);
  return u.toString();
}

// ---- Tokens ----

async function issueTokens(env, connectionId, now) {
  const access = newSecret('mdwa_');
  const refresh = newSecret('mdwr_');
  const add = 'INSERT INTO ai_tokens (hash, connection_id, kind, expires_at) VALUES (?, ?, ?, ?)';
  await env.DB.batch([
    env.DB.prepare('DELETE FROM ai_tokens WHERE connection_id = ? AND (expires_at < ? OR used_at < ?)').bind(
      connectionId,
      now,
      now - 86400000
    ),
    env.DB.prepare(add).bind(await sha256(access), connectionId, 'access', now + ACCESS_MS),
    env.DB.prepare(add).bind(await sha256(refresh), connectionId, 'refresh', now + REFRESH_MS),
  ]);
  return json(200, { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: 'reports' });
}

async function revoke(env, connectionId, now) {
  await env.DB.batch([
    env.DB.prepare('UPDATE ai_connections SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(now, connectionId),
    env.DB.prepare('DELETE FROM ai_tokens WHERE connection_id = ?').bind(connectionId),
  ]);
}

async function handleToken(req, env) {
  const bad = (error) => json(400, { error });
  const f = new URLSearchParams(await req.text());
  const now = Date.now();
  const clientId = f.get('client_id') || '';

  if (f.get('grant_type') === 'authorization_code') {
    // Taken out as it is read: a code works once
    const row = await env.DB.prepare('DELETE FROM ai_codes WHERE hash = ? RETURNING *').bind(await sha256(f.get('code') || '')).first();
    if (
      !row ||
      row.expires_at < now ||
      row.client_id !== clientId ||
      row.redirect_uri !== f.get('redirect_uri') ||
      row.challenge !== (await sha256(f.get('code_verifier') || ''))
    ) {
      return bad('invalid_grant');
    }
    const id = 'aic_' + crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO ai_connections (id, uid, client_id, client_name, can_write, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(id, row.uid, row.client_id, row.client_name, row.can_write, now, now)
      .run();
    return issueTokens(env, id, now);
  }

  if (f.get('grant_type') === 'refresh_token') {
    const hash = await sha256(f.get('refresh_token') || '');
    const row = await env.DB.prepare(
      `SELECT t.connection_id, t.expires_at, t.used_at, c.client_id FROM ai_tokens t
       JOIN ai_connections c ON c.id = t.connection_id
       WHERE t.hash = ? AND t.kind = 'refresh' AND c.revoked_at IS NULL`
    )
      .bind(hash)
      .first();
    if (!row || row.expires_at < now || row.client_id !== clientId) return bad('invalid_grant');
    if (row.used_at && now - row.used_at > REFRESH_GRACE_MS) {
      // An old one came back: someone else may hold a copy, so the connection ends
      await revoke(env, row.connection_id, now);
      return bad('invalid_grant');
    }
    await env.DB.prepare('UPDATE ai_tokens SET used_at = ? WHERE hash = ? AND used_at IS NULL').bind(now, hash).run();
    return issueTokens(env, row.connection_id, now);
  }
  return bad('unsupported_grant_type');
}

/** The connection behind an MCP request, or null. */
export async function readConnection(req, env) {
  const h = req.headers.get('authorization') || '';
  if (!/^Bearer mdwa_/i.test(h)) return null;
  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT c.id, c.uid, c.client_name, c.can_write, c.last_used_at FROM ai_tokens t
     JOIN ai_connections c ON c.id = t.connection_id
     WHERE t.hash = ? AND t.kind = 'access' AND t.expires_at > ? AND c.revoked_at IS NULL`
  )
    .bind(await sha256(h.slice(7).trim()), now)
    .first();
  if (!row) return null;
  if (now - row.last_used_at > 5 * 60000) {
    await env.DB.prepare('UPDATE ai_connections SET last_used_at = ? WHERE id = ?').bind(now, row.id).run();
  }
  return { id: row.id, uid: row.uid, clientName: row.client_name, canWrite: row.can_write === 1 };
}

// ---- The app's own calls ----

async function handleApp(action, req, env, origin) {
  const body = await req.json().catch(() => ({}));
  const params = body?.params && typeof body.params === 'object' ? body.params : {};
  if (action === 'request') {
    const r = readRequest(params, origin);
    if (r.error) return json(400, { ok: false, error: r.error });
    if (r.reject) return json(200, { ok: true, redirect: back(r, origin, { error: r.reject }) });
    return json(200, { ok: true, name: r.name, host: r.host, local: r.local });
  }

  const info = await extractAuth(req, env);
  if (info.error) return json(503, { ok: false, error: info.error });
  const auth = info.auth;
  if (!auth) return json(401, { ok: false, error: 'sign_in' });
  if (!auth.emailVerified) return json(403, { ok: false, error: 'email_not_verified' });
  const now = Date.now();

  if (action === 'decide') {
    const r = readRequest(params, origin);
    if (r.error) return json(400, { ok: false, error: r.error });
    if (r.reject || body.allow !== true) {
      return json(200, { ok: true, redirect: back(r, origin, { error: r.reject || 'access_denied' }) });
    }
    const user = await env.DB.prepare('SELECT 1 AS ok FROM docs WHERE path = ?').bind('users/' + auth.uid).first();
    if (!user) return json(409, { ok: false, error: 'no_profile' });
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM ai_connections WHERE uid = ? AND revoked_at IS NULL').bind(auth.uid).first();
    if (n.n >= MAX_CONNECTIONS) return json(409, { ok: false, error: 'too_many' });
    const code = newSecret('mdwc_');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_codes WHERE expires_at < ?').bind(now),
      env.DB.prepare(
        'INSERT INTO ai_codes (hash, uid, client_id, client_name, redirect_uri, challenge, can_write, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(await sha256(code), auth.uid, r.clientId, r.name, r.redirect, r.challenge, body.write === true ? 1 : 0, now + CODE_MS),
    ]);
    return json(200, { ok: true, redirect: back(r, origin, { code }) });
  }

  if (action === 'connections') {
    const res = await env.DB.prepare(
      'SELECT id, client_name, can_write, created_at, last_used_at FROM ai_connections WHERE uid = ? AND revoked_at IS NULL ORDER BY created_at DESC'
    )
      .bind(auth.uid)
      .all();
    return json(200, {
      ok: true,
      url: origin + '/mcp',
      connections: res.results.map((c) => ({
        id: c.id,
        name: c.client_name,
        canWrite: c.can_write === 1,
        createdAt: c.created_at,
        lastUsedAt: c.last_used_at,
      })),
      changes: await listChanges(env.DB, auth.uid),
    });
  }

  if (action === 'disconnect') {
    const own = await env.DB.prepare('SELECT id FROM ai_connections WHERE id = ? AND uid = ?').bind(String(body.id || ''), auth.uid).first();
    if (!own) return json(404, { ok: false, error: 'not_found' });
    await revoke(env, own.id, now);
    return json(200, { ok: true });
  }

  if (action === 'undo') {
    const done = await undoChange(env.DB, auth.uid, String(body.id || ''));
    return json(200, { ok: true, ...done });
  }
  return json(404, { ok: false, error: 'not_found' });
}

export async function handleAi(req, env) {
  const u = new URL(req.url);
  const p = u.pathname;
  const origin = publicOrigin(req);
  const post = req.method === 'POST';

  if (p.startsWith('/.well-known/oauth-protected-resource')) {
    return json(200, {
      resource: origin + '/mcp',
      authorization_servers: [origin],
      scopes_supported: ['reports'],
      bearer_methods_supported: ['header'],
      resource_name: 'مدوّن',
    });
  }
  if (p.startsWith('/.well-known/oauth-authorization-server')) {
    return json(200, {
      issuer: origin,
      authorization_endpoint: origin + '/api/oauth/authorize',
      token_endpoint: origin + '/api/oauth/token',
      registration_endpoint: origin + '/api/oauth/register',
      scopes_supported: ['reports'],
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    });
  }

  // The approval page is the app itself, on an address the offline copy of the app never answers.
  // Nobody may show it inside another site.
  if (p === '/api/oauth/authorize' && req.method === 'GET') {
    const page = await env.ASSETS.fetch(new Request(u.origin + '/'));
    const out = new Response(page.body, page);
    out.headers.set('cache-control', 'no-store');
    out.headers.set('x-frame-options', 'DENY');
    out.headers.set('content-security-policy', "frame-ancestors 'none'");
    out.headers.set('referrer-policy', 'no-referrer');
    return out;
  }

  try {
    if (Number(req.headers.get('content-length') || '0') > 65536) return json(413, { error: 'invalid_request' });
    if (post && p === '/api/oauth/register') {
      const b = await req.json().catch(() => null);
      const uris = Array.isArray(b?.redirect_uris) ? b.redirect_uris : [];
      if (!uris.length || uris.length > 5 || !uris.every(allowedRedirect)) {
        return json(400, { error: 'invalid_redirect_uri', error_description: 'This program is not supported.' });
      }
      const name = String(b.client_name || '').slice(0, 60);
      return json(201, {
        client_id: makeClientId(name, uris),
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: name,
        redirect_uris: uris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      });
    }
    if (post && p === '/api/oauth/token') return await handleToken(req, env);
    if (post && p.startsWith('/api/ai/')) return await handleApp(p.slice(8), req, env, origin);
  } catch (err) {
    if (err instanceof AiError) return json(409, { ok: false, error: err.message });
    if (/no such table: ai_/.test(String(err))) return json(503, { ok: false, error: 'not_enabled' });
    console.error('AI connection error on', p, err);
    return json(500, { ok: false, error: 'internal_error' });
  }
  return json(404, { ok: false, error: 'not_found' });
}
