// مدوّن — Cloudflare D1 JSON API + ported Firestore security rules.
//
// Routes (same origin, mounted under /api/* in worker/index.js before env.OLD):
//   POST /api/db/get
//   POST /api/db/query
//   POST /api/db/write
//   POST /api/reports/issue
//   POST /api/admin/credits
//   POST /api/admin/import
//
// Auth: Firebase ID token via Authorization: Bearer <token>, verified with
// Google's JWKS (reusing verifyFirebaseIdToken from ./media.js).
// Default policy: DENY everything not explicitly permitted by the ported rules.

import { handleAccountDelete } from './account.js';
import { verifyFirebaseIdToken } from './media.js';
import { forgetReportChanges } from './aiStore.js';
import { PERIOD_MS, DAY_MS, TRIAL, TRIAL_NAME, accountPlan, addPeriod, revisitCost, unissuedVisit } from '../src/lib/planRules.ts';
import { loadCatalog } from './plans.js';

const SEG_RE = /^[A-Za-z0-9_-]{1,128}$/;
const CODE_RE = /^[A-Za-z0-9_-]{6,40}$/;
const STRONG_CODE_RE = /^[A-Za-z0-9_-]{16,40}$/;
const SUPER_ADMIN_EMAIL = 'eng.ayeidh@gmail.com';
const MAX_BATCH_OPS = 500;
const MAX_IMPORT_DOCS = 500;
const MAX_QUERY_LIMIT = 1000;
const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB (supports bulk import / media fallback)

const API_PATHS = new Set([
  '/api/db/get',
  '/api/db/versions',
  '/api/rescue',
  '/api/db/query',
  '/api/db/write',
  '/api/reports/issue',
  '/api/reports/state',
  '/api/reports/revisit',
  '/api/admin/credits',
  '/api/admin/import',
  '/api/account/delete',
]);

export function isApiPath(pathname) {
  return API_PATHS.has(pathname);
}

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function deepClone(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(deepClone);
  const out = {};
  for (const k of Object.keys(v)) out[k] = deepClone(v[k]);
  return out;
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object') {
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    for (const k of ak) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function affectedKeys(before, after) {
  const b = before || {};
  const a = after || {};
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  const diff = new Set();
  for (const k of keys) {
    const inB = Object.prototype.hasOwnProperty.call(b, k);
    const inA = Object.prototype.hasOwnProperty.call(a, k);
    if (inB !== inA || !deepEqual(b[k], a[k])) diff.add(k);
  }
  return diff;
}

function hasOnly(iterable, allowed) {
  const allowSet = new Set(allowed);
  for (const k of iterable) {
    if (!allowSet.has(k)) return false;
  }
  return true;
}

function hasAny(iterable, list) {
  const check = new Set(list);
  for (const k of iterable) {
    if (check.has(k)) return true;
  }
  return false;
}

function hasAll(obj, required) {
  if (!isPlainObject(obj)) return false;
  for (const k of required) {
    if (!Object.prototype.hasOwnProperty.call(obj, k)) return false;
  }
  return true;
}

function arrIncludes(arr, val) {
  return Array.isArray(arr) && arr.includes(val);
}

// ---- Path helpers -----------------------------------------------------------

function parseDocPath(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.replace(/^\/+|\/+$/g, '');
  if (!trimmed) return null;
  const seg = trimmed.split('/');
  if (seg.length < 2 || seg.length % 2 !== 0 || seg.length > 6) return null;
  for (const s of seg) {
    if (!SEG_RE.test(s)) return null;
  }
  const path = seg.join('/');
  const col = seg[seg.length - 2];
  const id = seg[seg.length - 1];
  const parent = seg.length === 2 ? '' : seg.slice(0, -2).join('/');
  const workspaceId = seg[0] === 'workspaces' ? seg[1] : null;
  return { path, seg, parent, col, id, workspaceId };
}

function parseColPath(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.replace(/^\/+|\/+$/g, '');
  if (!trimmed) return null;
  const seg = trimmed.split('/');
  if (seg.length < 1 || seg.length % 2 !== 1 || seg.length > 5) return null;
  for (const s of seg) {
    if (!SEG_RE.test(s)) return null;
  }
  const col = seg[seg.length - 1];
  const parent = seg.length === 1 ? '' : seg.slice(0, -1).join('/');
  return { path: seg.join('/'), seg, parent, col };
}

// ---- Sentinel & update helpers ---------------------------------------------

function resolveSentinels(val, nowMs) {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map((x) => resolveSentinels(x, nowMs));
  if (isPlainObject(val)) {
    if (val.__serverTimestamp === true && Object.keys(val).length === 1) {
      return nowMs;
    }
    if (typeof val.__ts === 'number' && Number.isFinite(val.__ts) && Object.keys(val).length === 1) {
      return Math.trunc(val.__ts);
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = resolveSentinels(v, nowMs);
    }
    return out;
  }
  return val;
}

function setNestedField(target, dottedKey, value) {
  if (!dottedKey.includes('.')) {
    target[dottedKey] = value;
    return;
  }
  const parts = dottedKey.split('.');
  let cur = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (p === '__proto__' || p === 'constructor' || p === 'prototype') return;
    if (!isPlainObject(cur[p])) cur[p] = {};
    cur = cur[p];
  }
  const last = parts[parts.length - 1];
  if (last === '__proto__' || last === 'constructor' || last === 'prototype') return;
  cur[last] = value;
}

function applyUpdate(base, patch) {
  const next = deepClone(base);
  for (const [k, v] of Object.entries(patch)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (v === undefined) continue;
    setNestedField(next, k, deepClone(v));
  }
  return next;
}

function applyMerge(base, patch) {
  const next = base ? deepClone(base) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (v === undefined) continue;
    next[k] = deepClone(v);
  }
  return next;
}

// ---- D1 helpers -------------------------------------------------------------

async function readDocRow(db, path) {
  const row = await db
    .prepare('SELECT path, parent, col, id, workspace_id, data, created_at, updated_at FROM docs WHERE path = ?')
    .bind(path)
    .first();
  if (!row) return null;
  let parsed = {};
  try {
    parsed = JSON.parse(row.data);
  } catch {
    parsed = {};
  }
  return {
    path: row.path,
    parent: row.parent,
    col: row.col,
    id: row.id,
    workspace_id: row.workspace_id,
    data: parsed,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function upsertDocStmt(db, parsed, data, createdAt, updatedAt) {
  return db
    .prepare(
      `INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET
         parent = excluded.parent,
         col = excluded.col,
         id = excluded.id,
         workspace_id = excluded.workspace_id,
         data = excluded.data,
         created_at = COALESCE(docs.created_at, excluded.created_at),
         updated_at = excluded.updated_at`
    )
    .bind(
      parsed.path,
      parsed.parent,
      parsed.col,
      parsed.id,
      parsed.workspaceId,
      JSON.stringify(data),
      createdAt,
      updatedAt
    );
}

// ---- Auth extraction --------------------------------------------------------

export async function extractAuth(req, env) {
  const header = req.headers.get('authorization') || '';
  if (!header.startsWith('Bearer ')) return { auth: null, hasToken: false };
  const token = header.slice(7).trim();
  if (!token) return { auth: null, hasToken: false };
  let claims = null;
  try {
    claims = await verifyFirebaseIdToken(token, env);
  } catch {
    return { auth: null, hasToken: true, error: 'auth_unavailable' };
  }
  if (!claims) return { auth: null, hasToken: true, invalid: true };
  return {
    auth: {
      uid: claims.sub,
      email: String(claims.email || '').toLowerCase(),
      emailVerified: claims.email_verified === true,
      authTime: Number(claims.auth_time) || 0,
    },
    hasToken: true,
  };
}

// ---- Security Rules Engine (1-to-1 port of firestore.rules) -----------------

function createRuleContext(db, auth, nowMs, preloadedBefore, postStateMap) {
  const beforeCache = new Map(preloadedBefore || []); // path -> data | null
  let adminMemo = undefined;

  async function getBefore(path) {
    if (beforeCache.has(path)) return beforeCache.get(path);
    const row = await readDocRow(db, path);
    const val = row ? row.data : null;
    beforeCache.set(path, val);
    return val;
  }

  async function existsBefore(path) {
    return (await getBefore(path)) !== null;
  }

  async function getAfter(path) {
    if (postStateMap && postStateMap.has(path)) {
      return postStateMap.get(path);
    }
    return getBefore(path);
  }

  async function existsAfter(path) {
    return (await getAfter(path)) !== null;
  }

  async function isAdmin() {
    if (adminMemo !== undefined) return adminMemo;
    if (!auth || !auth.emailVerified) {
      adminMemo = false;
      return false;
    }
    if (auth.email === SUPER_ADMIN_EMAIL) {
      adminMemo = true;
      return true;
    }
    adminMemo = await existsBefore('admins/' + auth.uid);
    return adminMemo;
  }

  async function isMember(workspaceId) {
    if (!auth || !workspaceId) return false;
    const ws = await getBefore('workspaces/' + workspaceId);
    return Boolean(ws && arrIncludes(ws.memberIds, auth.uid));
  }

  async function isOwner(workspaceId) {
    if (!auth || !workspaceId) return false;
    const ws = await getBefore('workspaces/' + workspaceId);
    return Boolean(ws && ws.ownerId === auth.uid);
  }

  function isReqTime(v) {
    return typeof v === 'number' && v === nowMs;
  }

  return {
    auth,
    nowMs,
    getBefore,
    existsBefore,
    getAfter,
    existsAfter,
    isAdmin,
    isMember,
    isOwner,
    isReqTime,
  };
}

/** A withdrawn client report is closed to everyone but its own workspace. */
async function publicReportOpen(ctx, pub) {
  if (!pub || pub.isValid !== false) return true;
  return (await ctx.isMember(pub.workspaceId)) || (await ctx.isAdmin());
}

async function canGetDoc(ctx, parsed, docData) {
  const { seg } = parsed;
  const { auth } = ctx;

  // 2 segments: top-level collections
  if (seg.length === 2) {
    const [col, id] = seg;
    if (col === 'admins') {
      return Boolean((auth && auth.uid === id) || (await ctx.isAdmin()));
    }
    if (col === 'users') {
      return Boolean((auth && auth.uid === id) || (await ctx.isAdmin()));
    }
    if (col === 'profileChangeRequests') {
      if (await ctx.isAdmin()) return true;
      if (!auth) return false;
      return !docData || docData.userId === auth.uid;
    }
    if (col === 'workspaces') {
      if (await ctx.isAdmin()) return true;
      if (!auth) return false;
      if (!docData) return false;
      if (arrIncludes(docData.memberIds, auth.uid)) return true;
      if (auth.emailVerified && arrIncludes(docData.invitedEmails, auth.email)) return true;
      return false;
    }
    if (col === 'publicVerifications') return id.length >= 6 && id.length <= 40;
    if (col === 'publicReports') {
      return id.length >= 6 && id.length <= 40 && (await publicReportOpen(ctx, docData));
    }
    if (col === 'plans' || col === 'offers') {
      return true;
    }
    if (col === 'paymentRequests') {
      if (await ctx.isAdmin()) return true;
      if (!auth) return false;
      return !docData || docData.userId === auth.uid;
    }
    if (col === 'platformSettings') {
      if (id === 'adminGate') return await ctx.isAdmin();
      if (auth && (id === 'billing' || id === 'notes_library' || id === 'feedback')) return true;
      return false;
    }
    return false;
  }

  // 4 segments
  if (seg.length === 4) {
    const [root, rootId, sub] = seg;
    if (root === 'users' && sub === 'clientProjects') {
      return Boolean(auth && auth.uid === rootId);
    }
    if (root === 'workspaces') {
      if (['members', 'reports', 'clients', 'phrasebook', 'creditLedger'].includes(sub)) {
        return (await ctx.isAdmin()) || (await ctx.isMember(rootId));
      }
      return false;
    }
    if (root === 'publicReports' && (sub === 'defects' || sub === 'media')) {
      return (
        rootId.length >= 6 &&
        rootId.length <= 40 &&
        (await publicReportOpen(ctx, await ctx.getBefore('publicReports/' + rootId)))
      );
    }
    return false;
  }

  // 6 segments
  if (seg.length === 6) {
    const [root, wsId, sub1, _repId, sub2] = seg;
    if (root === 'workspaces' && sub1 === 'reports' && (sub2 === 'defects' || sub2 === 'media')) {
      return (await ctx.isAdmin()) || (await ctx.isMember(wsId));
    }
    return false;
  }

  return false;
}

/**
 * Checks whether listing a collection is permitted and whether per-document filtering is required.
 * Returns 'allow' | 'filter' | 'deny'.
 */
async function canListCollection(ctx, parsedCol) {
  const { seg } = parsedCol;
  const { auth } = ctx;

  if (seg.length === 1) {
    const [col] = seg;
    if (col === 'admins' || col === 'users' || col === 'publicVerifications' || col === 'publicReports' || col === 'feedback') {
      return (await ctx.isAdmin()) ? 'allow' : 'deny';
    }
    if (col === 'plans' || col === 'offers') {
      return 'allow';
    }
    if (col === 'workspaces' || col === 'paymentRequests' || col === 'profileChangeRequests') {
      if (await ctx.isAdmin()) return 'allow';
      return auth ? 'filter' : 'deny';
    }
    return 'deny';
  }

  if (seg.length === 3) {
    const [root, rootId, sub] = seg;
    if (root === 'users' && sub === 'clientProjects') {
      return auth && auth.uid === rootId ? 'allow' : 'deny';
    }
    if (root === 'workspaces') {
      if (['members', 'reports', 'clients', 'phrasebook', 'creditLedger'].includes(sub)) {
        return (await ctx.isAdmin()) || (await ctx.isMember(rootId)) ? 'allow' : 'deny';
      }
      return 'deny';
    }
    if (root === 'publicReports' && (sub === 'defects' || sub === 'media')) {
      return rootId.length >= 6 &&
        rootId.length <= 40 &&
        (await publicReportOpen(ctx, await ctx.getBefore('publicReports/' + rootId)))
        ? 'allow'
        : 'deny';
    }
    return 'deny';
  }

  if (seg.length === 5) {
    const [root, wsId, sub1, _repId, sub2] = seg;
    if (root === 'workspaces' && sub1 === 'reports' && (sub2 === 'defects' || sub2 === 'media')) {
      return (await ctx.isAdmin()) || (await ctx.isMember(wsId)) ? 'allow' : 'deny';
    }
    return 'deny';
  }

  return 'deny';
}

function docPassesListFilter(ctx, col, data) {
  const { auth } = ctx;
  if (!auth || !data) return false;
  if (col === 'workspaces') {
    if (arrIncludes(data.memberIds, auth.uid)) return true;
    if (auth.emailVerified && arrIncludes(data.invitedEmails, auth.email)) return true;
    return false;
  }
  if (col === 'paymentRequests' || col === 'profileChangeRequests') {
    return data.userId === auth.uid;
  }
  return false;
}

async function canWriteDoc(ctx, parsed, opKind, before, after) {
  // opKind: 'create' | 'update' | 'delete'
  const { seg } = parsed;
  const { auth } = ctx;
  const verified = Boolean(auth && auth.emailVerified);

  // ---- 2 segments ----
  if (seg.length === 2) {
    const [col, id] = seg;

    if (col === 'admins') {
      return verified && auth.email === SUPER_ADMIN_EMAIL;
    }

    if (col === 'users') {
      if (opKind === 'create') {
        return (
          verified &&
          auth.uid === id &&
          after.uid === id &&
          after.identityLocked === true &&
          ctx.isReqTime(after.createdAt) &&
          ctx.isReqTime(after.updatedAt)
        );
      }
      if (opKind === 'update') {
        if (after.uid !== before.uid || !ctx.isReqTime(after.updatedAt)) return false;
        if (await ctx.isAdmin()) return true;
        return (
          verified &&
          auth.uid === id &&
          before.identityLocked === true &&
          after.identityLocked === true &&
          hasOnly(affectedKeys(before, after), [
            'specialty',
            'officeName',
            'stampDataUrl',
            'activeWorkspaceId',
            'reportTextDefaults',
            'customization',
            'updatedAt',
          ])
        );
      }
      return false;
    }

    if (col === 'profileChangeRequests') {
      if (opKind === 'create') {
        return (
          verified &&
          after.userId === auth.uid &&
          after.status === 'pending' &&
          ctx.isReqTime(after.createdAt) &&
          ctx.isReqTime(after.updatedAt)
        );
      }
      if (opKind === 'update') {
        return (
          (await ctx.isAdmin()) &&
          before.status === 'pending' &&
          (after.status === 'approved' || after.status === 'rejected') &&
          ctx.isReqTime(after.updatedAt) &&
          hasOnly(affectedKeys(before, after), ['status', 'adminNote', 'updatedAt'])
        );
      }
      return false;
    }

    if (col === 'workspaces') {
      if (opKind === 'create') {
        if (!verified) return false;
        if (await ctx.existsBefore('users/' + auth.uid)) return false;
        const userAfter = await ctx.getAfter('users/' + auth.uid);
        if (!userAfter || userAfter.activeWorkspaceId !== id) return false;
        return (
          after.ownerId === auth.uid &&
          after.planId === 'starter_trial' &&
          after.reportCredits === 2 &&
          after.maxMembers === 1 &&
          // A subscription or paid visits never start from the browser
          !hasAny(Object.keys(after), ['monthlyCredits', 'monthlyCreditsExpireAt', 'proUntil', 'revisitCredits']) &&
          Array.isArray(after.memberIds) &&
          after.memberIds.length === 1 &&
          after.memberIds[0] === auth.uid &&
          ctx.isReqTime(after.createdAt) &&
          ctx.isReqTime(after.updatedAt)
        );
      }
      if (opKind === 'update') {
        if (!verified) return false;
        if (after.ownerId !== before.ownerId) return false;
        if (!ctx.isReqTime(after.updatedAt)) return false;
        if (!Number.isInteger(after.reportCredits) || after.reportCredits < 0) return false;
        if (await ctx.isAdmin()) return true;
        const diff = affectedKeys(before, after);
        if (
          before.ownerId === auth.uid &&
          Array.isArray(after.memberIds) &&
          after.memberIds.length <= before.maxMembers &&
          hasOnly(diff, ['name', 'type', 'memberIds', 'memberRoles', 'invitedEmails', 'invitedRoles', 'companyLogoDataUrl', 'companyName', 'updatedAt']) &&
          String(after.companyLogoDataUrl || '').length <= 300000
        ) {
          return true;
        }
        if (
          arrIncludes(before.memberIds, auth.uid) &&
          after.reportCredits === before.reportCredits - 1 &&
          hasOnly(diff, ['reportCredits', 'updatedAt']) &&
          // Only reports that never end: a plan's report is spent by /api/reports/issue
          before.reportCredits - (Number(before.monthlyCredits) || 0) >= 1
        ) {
          return true;
        }
        return false;
      }
      return false;
    }

    if (col === 'publicVerifications') {
      if (opKind === 'create') {
        if (!verified) return false;
        const reqKeys = ['verifyCode', 'workspaceId', 'reportId', 'engineerName', 'firstIssuedAt', 'isValid', 'updatedAt'];
        if (!hasAll(after, reqKeys) || !hasOnly(Object.keys(after), reqKeys)) return false;
        if (after.verifyCode !== id) return false;
        if (!(await ctx.isMember(after.workspaceId))) return false;
        const repAfter = await ctx.getAfter(`workspaces/${after.workspaceId}/reports/${after.reportId}`);
        if (!repAfter || repAfter.creditConsumed !== true || repAfter.verifyCode !== id || repAfter.workspaceId !== after.workspaceId) {
          return false;
        }
        const userDoc = await ctx.getBefore('users/' + auth.uid);
        if (!userDoc || after.engineerName !== userDoc.fullName) return false;
        return ctx.isReqTime(after.updatedAt);
      }
      if (opKind === 'update') {
        if (!verified || !ctx.isReqTime(after.updatedAt)) return false;
        const diff = affectedKeys(before, after);
        if (await ctx.isAdmin()) {
          return hasOnly(diff, ['engineerName', 'isValid', 'updatedAt']);
        }
        if (await ctx.isMember(before.workspaceId)) {
          return hasOnly(diff, ['isValid', 'updatedAt']);
        }
        return false;
      }
      return false;
    }

    if (col === 'publicReports') {
      if (opKind === 'create') {
        if (!verified) return false;
        if (id.length < 16 || id.length > 40) return false;
        if (after.verifyCode !== id) return false;
        if (!(await ctx.isMember(after.workspaceId))) return false;
        const repAfter = await ctx.getAfter(`workspaces/${after.workspaceId}/reports/${after.reportId}`);
        if (
          !repAfter ||
          repAfter.creditConsumed !== true ||
          repAfter.verifyCode !== id ||
          repAfter.workspaceId !== after.workspaceId ||
          repAfter.title !== after.title ||
          repAfter.propertyType !== after.propertyType ||
          repAfter.city !== after.city ||
          repAfter.district !== after.district ||
          repAfter.deedNumber !== after.deedNumber ||
          repAfter.buildingAgeYears !== after.buildingAgeYears ||
          repAfter.areaSqm !== after.areaSqm ||
          repAfter.clientName !== after.clientName ||
          repAfter.inspectionDate !== after.inspectionDate
        ) {
          return false;
        }
        return ctx.isReqTime(after.updatedAt);
      }
      if (opKind === 'update') {
        if (!verified || !ctx.isReqTime(after.updatedAt)) return false;
        if (await ctx.isAdmin()) return true;
        if (!(await ctx.isMember(before.workspaceId))) return false;
        const repBefore = await ctx.getBefore(`workspaces/${before.workspaceId}/reports/${before.reportId}`);
        if (!repBefore || repBefore.creditConsumed !== true) return false;
        const diff = affectedKeys(before, after);
        return !hasAny(diff, [
          'verifyCode',
          'workspaceId',
          'reportId',
          'title',
          'propertyType',
          'city',
          'district',
          'deedNumber',
          'buildingAgeYears',
          'areaSqm',
          'clientName',
          'inspectionDate',
          'firstIssuedAt',
        ]);
      }
      return false;
    }

    if (col === 'plans' || col === 'offers') {
      return await ctx.isAdmin();
    }

    if (col === 'paymentRequests') {
      if (opKind === 'create') {
        if (!verified) return false;
        if (!(await ctx.isMember(after.workspaceId))) return false;
        return (
          after.userId === auth.uid &&
          after.status === 'pending' &&
          ctx.isReqTime(after.createdAt) &&
          ctx.isReqTime(after.updatedAt)
        );
      }
      if (opKind === 'update') {
        return (
          (await ctx.isAdmin()) &&
          before.status === 'pending' &&
          (after.status === 'approved' || after.status === 'rejected') &&
          ctx.isReqTime(after.updatedAt) &&
          hasOnly(affectedKeys(before, after), ['status', 'adminNote', 'updatedAt'])
        );
      }
      return false;
    }

    if (col === 'platformSettings') {
      if (opKind === 'create' || opKind === 'update') {
        return (
          (await ctx.isAdmin()) &&
          ['adminGate', 'billing', 'notes_library', 'feedback'].includes(id) &&
          ctx.isReqTime(after.updatedAt)
        );
      }
      return false;
    }

    // An engineer's rating after exporting a report: one per engineer per report, read by admins only
    if (col === 'feedback') {
      if (opKind === 'delete' || !verified) return false;
      const keys = ['userId', 'userName', 'workspaceId', 'reportId', 'source', 'rating', 'comment', 'createdAt'];
      if (!hasAll(after, keys) || !hasOnly(Object.keys(after), keys)) return false;
      if (after.userId !== auth.uid || id !== `${auth.uid}_${after.reportId}`) return false;
      if (!Number.isInteger(after.rating) || after.rating < 1 || after.rating > 5) return false;
      if (typeof after.comment !== 'string' || after.comment.length > 500) return false;
      if (after.source !== 'pdf' && after.source !== 'zip') return false;
      if (!ctx.isReqTime(after.createdAt)) return false;
      if (typeof after.workspaceId !== 'string' || !(await ctx.isMember(after.workspaceId))) return false;
      const report = await ctx.getBefore(`workspaces/${after.workspaceId}/reports/${after.reportId}`);
      const user = await ctx.getBefore('users/' + auth.uid);
      return Boolean(report && report.creditConsumed === true && user && after.userName === user.fullName);
    }

    return false;
  }

  // ---- 4 segments ----
  if (seg.length === 4) {
    const [root, rootId, sub, docId] = seg;

    if (root === 'users' && sub === 'clientProjects') {
      if (opKind === 'delete') {
        return Boolean(auth && auth.uid === rootId);
      }
      return (
        verified &&
        auth.uid === rootId &&
        typeof after.name === 'string' &&
        after.name.length > 0 &&
        after.name.length <= 80 &&
        Array.isArray(after.findings) &&
        after.findings.length <= 400
      );
    }

    if (root === 'workspaces' && sub === 'members') {
      if (opKind === 'create') {
        if (!verified) return false;
        if (after.uid !== docId) return false;
        if (!['owner', 'inspector', 'reviewer'].includes(after.role)) return false;
        if (!ctx.isReqTime(after.joinedAt)) return false;
        if ((await ctx.isAdmin()) || (await ctx.isOwner(rootId))) return true;
        if (docId === auth.uid) {
          const wsAfter = await ctx.getAfter('workspaces/' + rootId);
          return Boolean(wsAfter && arrIncludes(wsAfter.memberIds, auth.uid));
        }
        return false;
      }
      if (opKind === 'update') {
        return ((await ctx.isAdmin()) || (await ctx.isOwner(rootId))) && ['owner', 'inspector', 'reviewer'].includes(after.role);
      }
      if (opKind === 'delete') {
        return (await ctx.isAdmin()) || (await ctx.isOwner(rootId));
      }
      return false;
    }

    if (root === 'workspaces' && sub === 'reports') {
      if (opKind === 'create') {
        return (
          verified &&
          (await ctx.isMember(rootId)) &&
          after.workspaceId === rootId &&
          after.createdByUid === auth.uid &&
          after.status === 'draft' &&
          after.creditConsumed === false &&
          after.revisionNumber === 0 &&
          after.issuedVisits === undefined &&
          ctx.isReqTime(after.createdAt) &&
          ctx.isReqTime(after.updatedAt)
        );
      }
      if (opKind === 'update') {
        if (!verified || after.workspaceId !== rootId || !ctx.isReqTime(after.updatedAt)) return false;
        if (await ctx.isAdmin()) return true;
        if (!(await ctx.isMember(rootId))) return false;
        const diff = affectedKeys(before, after);
        if (hasAny(diff, ['workspaceId', 'createdByUid', 'createdAt', 'issuedVisits'])) return false;
        if (
          before.creditConsumed === false &&
          after.creditConsumed === false &&
          after.status !== 'published' &&
          after.revisionNumber === before.revisionNumber &&
          !hasAny(diff, ['verifyCode', 'creditConsumed', 'firstIssuedAt'])
        ) {
          return true;
        }
        if (
          before.creditConsumed === true &&
          after.creditConsumed === true &&
          !hasAny(diff, [
            'title',
            'propertyType',
            'city',
            'district',
            'deedNumber',
            'buildingAgeYears',
            'areaSqm',
            'clientId',
            'clientName',
            'clientPhone',
            'inspectionDate',
            'verifyCode',
            'firstIssuedAt',
          ])
        ) {
          return true;
        }
        if (
          before.creditConsumed === false &&
          after.creditConsumed === true &&
          after.status === 'published' &&
          after.revisionNumber === 1 &&
          typeof after.verifyCode === 'string' &&
          after.verifyCode.length >= 16
        ) {
          const wsBefore = await ctx.getBefore('workspaces/' + rootId);
          const wsAfter = await ctx.getAfter('workspaces/' + rootId);
          if (
            wsBefore &&
            wsAfter &&
            wsAfter.reportCredits === wsBefore.reportCredits - 1 &&
            (await ctx.existsAfter('publicReports/' + after.verifyCode))
          ) {
            return true;
          }
        }
        return false;
      }
      if (opKind === 'delete') {
        return (await ctx.isAdmin()) || ((await ctx.isOwner(rootId)) && (!before || before.creditConsumed === false));
      }
      return false;
    }

    if (root === 'workspaces' && (sub === 'clients' || sub === 'phrasebook')) {
      if (opKind === 'delete') {
        return (await ctx.isAdmin()) || (await ctx.isMember(rootId));
      }
      return verified && ((await ctx.isAdmin()) || (await ctx.isMember(rootId))) && after.workspaceId === rootId;
    }

    if (root === 'workspaces' && sub === 'creditLedger') {
      if (opKind !== 'create') return false;
      if (!verified || after.workspaceId !== rootId || !ctx.isReqTime(after.createdAt)) return false;
      if (await ctx.isAdmin()) return true;
      if (!(await ctx.isMember(rootId)) || after.actorUid !== auth.uid) return false;
      if (after.type === 'initial_publish' && after.delta === -1) {
        const wsBefore = await ctx.getBefore('workspaces/' + rootId);
        const wsAfter = await ctx.getAfter('workspaces/' + rootId);
        return Boolean(wsBefore && wsAfter && wsAfter.reportCredits === wsBefore.reportCredits - 1);
      }
      if (after.type === 'reissue_free' && after.delta === 0) {
        const rep = await ctx.getBefore(`workspaces/${rootId}/reports/${after.reportId}`);
        return Boolean(rep && rep.creditConsumed === true);
      }
      return false;
    }

    if (root === 'publicReports' && sub === 'defects') {
      if (opKind === 'delete') {
        return (await ctx.isAdmin()) || (before && (await ctx.isMember(before.workspaceId)));
      }
      if (!verified) return false;
      if (!(await ctx.isMember(after.workspaceId))) return false;
      if ('photos' in after && (!Array.isArray(after.photos) || after.photos.length > 100)) return false;
      const pub = await ctx.getBefore('publicReports/' + rootId);
      return Boolean(pub && pub.workspaceId === after.workspaceId);
    }

    if (root === 'publicReports' && sub === 'media') {
      if (opKind === 'delete') {
        return (await ctx.isAdmin()) || (before && (await ctx.isMember(before.workspaceId)));
      }
      if (!verified) return false;
      if (!hasOnly(Object.keys(after), ['workspaceId', 'reportId', 'dataUrl', 'fileName', 'createdAt'])) return false;
      if (typeof after.dataUrl !== 'string' || after.dataUrl.length > 750000) return false;
      if (!(await ctx.isMember(after.workspaceId))) return false;
      const pub = await ctx.getBefore('publicReports/' + rootId);
      return Boolean(pub && pub.workspaceId === after.workspaceId);
    }

    return false;
  }

  // ---- 6 segments ----
  if (seg.length === 6) {
    const [root, wsId, sub1, repId, sub2] = seg;
    if (root === 'workspaces' && sub1 === 'reports' && sub2 === 'defects') {
      if (opKind === 'delete') {
        return (await ctx.isAdmin()) || (await ctx.isMember(wsId));
      }
      return (
        verified &&
        ((await ctx.isAdmin()) || (await ctx.isMember(wsId))) &&
        after.workspaceId === wsId &&
        after.reportId === repId &&
        (!('photos' in after) || (Array.isArray(after.photos) && after.photos.length <= 100)) &&
        ctx.isReqTime(after.updatedAt)
      );
    }

    if (root === 'workspaces' && sub1 === 'reports' && sub2 === 'media') {
      if (opKind === 'delete') {
        return (await ctx.isAdmin()) || (await ctx.isMember(wsId));
      }
      return (
        verified &&
        (await ctx.isMember(wsId)) &&
        hasOnly(Object.keys(after), ['workspaceId', 'reportId', 'dataUrl', 'fileName', 'createdAt']) &&
        after.workspaceId === wsId &&
        after.reportId === repId &&
        typeof after.dataUrl === 'string' &&
        after.dataUrl.length <= 750000 &&
        ctx.isReqTime(after.createdAt)
      );
    }
  }

  return false;
}

// ---- Query evaluator --------------------------------------------------------

function getFieldValue(row, field) {
  if (field === '__name__') return row.id;
  if (!field.includes('.')) return row.data?.[field];
  const parts = field.split('.');
  let cur = row.data;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

function compareValues(a, b) {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

function matchesWhere(row, clause) {
  const val = getFieldValue(row, clause.field);
  const target = clause.value;
  switch (clause.op) {
    case '==':
      return deepEqual(val, target);
    case '!=':
      return !deepEqual(val, target);
    case '<':
      return val !== undefined && val !== null && compareValues(val, target) < 0;
    case '<=':
      return val !== undefined && val !== null && compareValues(val, target) <= 0;
    case '>':
      return val !== undefined && val !== null && compareValues(val, target) > 0;
    case '>=':
      return val !== undefined && val !== null && compareValues(val, target) >= 0;
    case 'array-contains':
      return Array.isArray(val) && val.some((x) => deepEqual(x, target));
    case 'in':
      return Array.isArray(target) && target.some((x) => deepEqual(val, x));
    default:
      return false;
  }
}

// ---- Endpoint handlers ------------------------------------------------------

// Saves copies of documents a phone still holds in the old offline storage, for an admin to
// review and move into docs. Only the user's own workspace and own user documents.
async function handleRescue(body, authInfo, env) {
  const auth = authInfo.auth;
  if (!auth) return json(401, { ok: false, error: 'sign_in' });
  const docs = Array.isArray(body?.docs) ? body.docs : [];
  if (!docs.length || docs.length > 500) return json(400, { ok: false, error: 'docs_must_be_1_to_500' });
  const ctx = createRuleContext(env.DB, auth, Date.now(), null, null);
  const memberOf = new Map();
  const now = Date.now();
  const stmts = [];
  for (const item of docs) {
    const parsed = parseDocPath(item?.path);
    if (!parsed || !isPlainObject(item?.data)) return json(400, { ok: false, error: 'invalid_doc' });
    let allowed = false;
    if (parsed.seg[0] === 'users') allowed = parsed.seg[1] === auth.uid;
    else if (parsed.workspaceId) {
      if (!memberOf.has(parsed.workspaceId)) {
        let ok = await ctx.isMember(parsed.workspaceId);
        if (!ok) {
          // An old space that never reached Cloudflare (a phone still on the old app). The copy only
          // lands in the rescue table under this user, for the admin to check; nothing goes live.
          const row = await env.DB.prepare('SELECT 1 FROM docs WHERE path = ?').bind('workspaces/' + parsed.workspaceId).first();
          ok = !row;
        }
        memberOf.set(parsed.workspaceId, ok);
      }
      allowed = memberOf.get(parsed.workspaceId);
    }
    if (!allowed) return json(403, { ok: false, error: 'not_yours', path: parsed.path });
    stmts.push(
      env.DB.prepare(
        'INSERT INTO rescue (uid, path, data, saved_at) VALUES (?, ?, ?, ?) ON CONFLICT(uid, path) DO UPDATE SET data = excluded.data, saved_at = excluded.saved_at'
      ).bind(auth.uid, parsed.path, JSON.stringify(item.data), now)
    );
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return json(200, { ok: true, saved: stmts.length });
}

// Change counters per collection path (numbers only, nothing private). One small read per poll.
async function handleVersions(body, env) {
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  const clean = [...new Set(keys.filter((k) => typeof k === 'string' && k.length > 0 && k.length <= 400))].slice(0, 60);
  const versions = {};
  if (clean.length) {
    const marks = clean.map(() => '?').join(',');
    const res = await env.DB.prepare(`SELECT key, v FROM coll_versions WHERE key IN (${marks})`).bind(...clean).all();
    for (const r of res.results || []) versions[r.key] = r.v;
  }
  return json(200, { ok: true, versions });
}

async function handleGet(body, authInfo, env) {
  const parsed = parseDocPath(body?.path);
  if (!parsed) return json(400, { ok: false, error: 'invalid_path' });

  const row = await readDocRow(env.DB, parsed.path);
  const preloaded = new Map([[parsed.path, row ? row.data : null]]);
  const ctx = createRuleContext(env.DB, authInfo.auth, Date.now(), preloaded, null);

  const allowed = await canGetDoc(ctx, parsed, row ? row.data : null);
  if (!allowed) {
    return json(authInfo.auth ? 403 : 401, { ok: false, error: 'Missing or insufficient permissions.' });
  }
  if (!row) {
    return json(200, { ok: true, exists: false, path: parsed.path, id: parsed.id });
  }
  return json(200, {
    ok: true,
    exists: true,
    path: row.path,
    id: row.id,
    data: row.data,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

async function handleQuery(body, authInfo, env) {
  const parsedCol = parseColPath(body?.path);
  if (!parsedCol) return json(400, { ok: false, error: 'invalid_collection_path' });

  const ctx = createRuleContext(env.DB, authInfo.auth, Date.now(), null, null);
  const access = await canListCollection(ctx, parsedCol);
  if (access === 'deny') {
    return json(authInfo.auth ? 403 : 401, { ok: false, error: 'Missing or insufficient permissions.' });
  }

  const wheres = Array.isArray(body?.where) ? body.where : [];
  const orderBys = Array.isArray(body?.orderBy) ? body.orderBy : [];
  const lim = typeof body?.limit === 'number' && Number.isFinite(body.limit)
    ? Math.max(1, Math.min(MAX_QUERY_LIMIT, Math.trunc(body.limit)))
    : null;
  const startAfter = isPlainObject(body?.startAfter) ? body.startAfter : null;

  // Validate operators
  const VALID_OPS = new Set(['==', '!=', '<', '<=', '>', '>=', 'array-contains', 'in']);
  for (const w of wheres) {
    if (!isPlainObject(w) || typeof w.field !== 'string' || !VALID_OPS.has(w.op)) {
      return json(400, { ok: false, error: 'invalid_where_clause' });
    }
  }
  for (const o of orderBys) {
    if (!isPlainObject(o) || typeof o.field !== 'string' || (o.dir !== 'asc' && o.dir !== 'desc')) {
      return json(400, { ok: false, error: 'invalid_orderby_clause' });
    }
  }

  const res = await env.DB
    .prepare('SELECT path, id, data, created_at, updated_at FROM docs WHERE parent = ? AND col = ?')
    .bind(parsedCol.parent, parsedCol.col)
    .all();

  let rows = (res.results || []).map((r) => {
    let data = {};
    try {
      data = JSON.parse(r.data);
    } catch {
      data = {};
    }
    return {
      path: r.path,
      id: r.id,
      data,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });

  if (access === 'filter') {
    rows = rows.filter((r) => docPassesListFilter(ctx, parsedCol.col, r.data));
  }

  if (wheres.length > 0) {
    rows = rows.filter((r) => wheres.every((w) => matchesWhere(r, w)));
  }

  if (orderBys.length > 0) {
    rows.sort((a, b) => {
      for (const o of orderBys) {
        const cmp = compareValues(getFieldValue(a, o.field), getFieldValue(b, o.field));
        if (cmp !== 0) return o.dir === 'desc' ? -cmp : cmp;
      }
      return a.id.localeCompare(b.id);
    });
  } else {
    rows.sort((a, b) => a.id.localeCompare(b.id));
  }

  if (startAfter) {
    const cursorId = typeof startAfter.id === 'string' ? startAfter.id : null;
    const cursorValues = Array.isArray(startAfter.values) ? startAfter.values : null;
    if (orderBys.length > 0 && cursorValues && cursorValues.length === orderBys.length) {
      rows = rows.filter((r) => {
        for (let i = 0; i < orderBys.length; i++) {
          const o = orderBys[i];
          const cmp = compareValues(getFieldValue(r, o.field), cursorValues[i]);
          if (cmp !== 0) return o.dir === 'desc' ? cmp < 0 : cmp > 0;
        }
        if (cursorId !== null) return r.id.localeCompare(cursorId) > 0;
        return false;
      });
    } else if (cursorId !== null) {
      const idx = rows.findIndex((r) => r.id === cursorId);
      if (idx >= 0) rows = rows.slice(idx + 1);
    }
  }

  if (lim !== null && rows.length > lim) {
    rows = rows.slice(0, lim);
  }

  return json(200, { ok: true, docs: rows });
}

async function handleWrite(body, authInfo, env) {
  if (!authInfo.auth) {
    return json(401, { ok: false, error: 'Missing or insufficient permissions.' });
  }
  const ops = body?.ops;
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > MAX_BATCH_OPS) {
    return json(400, { ok: false, error: 'invalid_ops' });
  }

  const nowMs = Date.now();
  const parsedOps = [];
  const uniquePaths = new Set();

  for (const op of ops) {
    if (!isPlainObject(op)) return json(400, { ok: false, error: 'invalid_op' });
    if (!['set', 'merge', 'update', 'delete'].includes(op.type)) {
      return json(400, { ok: false, error: 'invalid_op_type' });
    }
    const parsed = parseDocPath(op.path);
    if (!parsed) return json(400, { ok: false, error: 'invalid_path' });
    if (op.type !== 'delete' && !isPlainObject(op.data)) {
      return json(400, { ok: false, error: 'invalid_op_data' });
    }
    uniquePaths.add(parsed.path);
    parsedOps.push({ type: op.type, parsed, rawData: op.data });
  }

  // Load existing rows for every target path
  const preloadedRows = new Map(); // path -> row | null
  const preloadedBefore = new Map(); // path -> data | null
  for (const p of uniquePaths) {
    const row = await readDocRow(env.DB, p);
    preloadedRows.set(p, row);
    preloadedBefore.set(p, row ? row.data : null);
  }

  // Compute simulated post-batch state for getAfter / existsAfter rules
  const postState = new Map(preloadedBefore);
  const transitions = [];

  for (const op of parsedOps) {
    const cur = postState.get(op.parsed.path) || null;
    if (op.type === 'delete') {
      transitions.push({ op, opKind: 'delete', before: cur, after: null });
      postState.set(op.parsed.path, null);
    } else if (op.type === 'update') {
      if (!cur) {
        return json(404, { ok: false, error: `No document to update: ${op.parsed.path}` });
      }
      const resolved = resolveSentinels(op.rawData, nowMs);
      const next = applyUpdate(cur, resolved);
      transitions.push({ op, opKind: 'update', before: cur, after: next });
      postState.set(op.parsed.path, next);
    } else if (op.type === 'merge') {
      const resolved = resolveSentinels(op.rawData, nowMs);
      const next = applyMerge(cur, resolved);
      transitions.push({ op, opKind: cur ? 'update' : 'create', before: cur, after: next });
      postState.set(op.parsed.path, next);
    } else {
      // set
      const resolved = resolveSentinels(op.rawData, nowMs);
      transitions.push({ op, opKind: cur ? 'update' : 'create', before: cur, after: resolved });
      postState.set(op.parsed.path, resolved);
    }
  }

  const ctx = createRuleContext(env.DB, authInfo.auth, nowMs, preloadedBefore, postState);

  for (const tr of transitions) {
    if (tr.opKind === 'delete' && !tr.before) {
      // Deleting a non-existent doc is a no-op if delete rule allows; check rule with null before.
      const ok = await canWriteDoc(ctx, tr.op.parsed, 'delete', null, null);
      if (!ok) return json(403, { ok: false, error: 'Missing or insufficient permissions.' });
      continue;
    }
    const ok = await canWriteDoc(ctx, tr.op.parsed, tr.opKind, tr.before, tr.after);
    if (!ok) {
      return json(403, { ok: false, error: 'Missing or insufficient permissions.' });
    }
  }

  // Compile final D1 statements (one statement per touched path)
  const stmts = [];
  for (const tr of transitions) {
    if (tr.opKind === 'create' && tr.op.parsed.col === 'workspaces' && tr.op.parsed.seg.length === 2 && tr.after) {
      await startFreeMonth(env.DB, tr.op.parsed.path, postState, authInfo.auth, nowMs, stmts);
    }
  }
  for (const path of uniquePaths) {
    const parsed = parseDocPath(path);
    const finalData = postState.get(path);
    if (finalData === null) {
      stmts.push(env.DB.prepare('DELETE FROM docs WHERE path = ?').bind(path));
    } else {
      const prevRow = preloadedRows.get(path);
      const createdAt =
        prevRow?.createdAt ??
        (typeof finalData.createdAt === 'number' ? finalData.createdAt : nowMs);
      const updatedAt = typeof finalData.updatedAt === 'number' ? finalData.updatedAt : nowMs;
      stmts.push(upsertDocStmt(env.DB, parsed, finalData, createdAt, updatedAt));
    }
  }

  if (stmts.length > 0) {
    await env.DB.batch(stmts);
  }

  return json(200, { ok: true, now: nowMs, count: stmts.length });
}

/**
 * Whether a one-row statement on docs wrote its row. meta.changes also counts the row that the
 * docs_ver_* triggers write in coll_versions, so a successful write reports 2, not 1.
 */
function didWrite(result) {
  return (result?.meta?.changes || 0) > 0;
}

// ---- The free month of a new account ----------------------------------------

async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** One mailbox is one person: name+tag@ and, for Gmail, dots and googlemail.com are the same address. */
function mailbox(email) {
  let [name, host] = String(email || '').toLowerCase().split('@');
  if (!host) return '';
  name = name.split('+')[0];
  if (host === 'googlemail.com') host = 'gmail.com';
  if (host === 'gmail.com') name = name.replaceAll('.', '');
  return `${name}@${host}`;
}

/**
 * While the two plans are on sale a new account starts with a month of «محترف» instead of the 2 trial reports.
 * Once for each email and membership number: a fingerprint of both stays after the account is deleted.
 */
async function startFreeMonth(db, wsPath, postState, auth, nowMs, stmts) {
  const catalog = await loadCatalog(db);
  const ws = postState.get(wsPath);
  if (!catalog.live || !auth || ws?.ownerId !== auth.uid) return;
  const member = String(postState.get('users/' + auth.uid)?.sceNumber || '').replace(/\s/g, '');
  const keys = [`email:${mailbox(auth.email)}`];
  if (member) keys.push(`sce:${member}`);
  const paths = await Promise.all(keys.map(async (k) => 'trialClaims/' + (await sha256('mudawen-trial:' + k))));
  const seen = (await Promise.all(paths.map((p) => readDocRow(db, p)))).some(Boolean);
  postState.set(
    wsPath,
    seen
      ? { ...ws, planName: 'بدون اشتراك', reportCredits: 0 }
      : {
          ...ws,
          planName: TRIAL_NAME,
          ...addPeriod({}, catalog, 'pro', TRIAL.reports, nowMs, TRIAL.days * DAY_MS),
        }
  );
  for (const p of paths) {
    const seg = p.split('/');
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at)
           VALUES (?, '', ?, ?, NULL, ?, ?, ?)`
        )
        .bind(p, seg[0], seg[1], JSON.stringify({ createdAt: nowMs }), nowMs, nowMs)
    );
  }
}

// ---- Atomic Report Issue / Free Re-issue ------------------------------------

async function handleReportIssue(body, authInfo, env) {
  if (!authInfo.auth || !authInfo.auth.emailVerified) {
    return json(401, { ok: false, error: 'Missing or insufficient permissions.' });
  }
  const workspaceId = typeof body?.workspaceId === 'string' ? body.workspaceId.trim() : '';
  const reportId = typeof body?.reportId === 'string' ? body.reportId.trim() : '';
  if (!SEG_RE.test(workspaceId) || !SEG_RE.test(reportId)) {
    return json(400, { ok: false, error: 'invalid_ids' });
  }

  const nowMs = Date.now();
  const wsPath = `workspaces/${workspaceId}`;
  const repPath = `workspaces/${workspaceId}/reports/${reportId}`;

  const [wsRow, repRow, userRow] = await Promise.all([
    readDocRow(env.DB, wsPath),
    readDocRow(env.DB, repPath),
    readDocRow(env.DB, `users/${authInfo.auth.uid}`),
  ]);

  if (!wsRow) return json(404, { ok: false, error: 'workspace_not_found' });
  if (!repRow) return json(404, { ok: false, error: 'report_not_found' });

  const preloaded = new Map([
    [wsPath, wsRow.data],
    [repPath, repRow.data],
    [`users/${authInfo.auth.uid}`, userRow ? userRow.data : null],
  ]);
  const ctx = createRuleContext(env.DB, authInfo.auth, nowMs, preloaded, null);
  const admin = await ctx.isAdmin();
  const member = arrIncludes(wsRow.data.memberIds, authInfo.auth.uid);
  if (!admin && !member) {
    return json(403, { ok: false, error: 'Missing or insufficient permissions.' });
  }

  const report = repRow.data;
  const isFirstIssue = !report.creditConsumed;
  const nowIso = new Date(nowMs).toISOString();
  const ledgerId =
    typeof body?.ledgerId === 'string' && SEG_RE.test(body.ledgerId)
      ? body.ledgerId
      : `led_${nowMs.toString(36)}_${crypto.randomUUID().slice(0, 8)}`;

  const engineerSnapshot = isPlainObject(body?.engineerSnapshot) ? resolveSentinels(body.engineerSnapshot, nowMs) : {};
  const verifiedEngineerName = admin
    ? String(engineerSnapshot.fullName || userRow?.data?.fullName || '').slice(0, 120)
    : String(userRow?.data?.fullName || '').slice(0, 120);
  if (!verifiedEngineerName) {
    return json(400, { ok: false, error: 'missing_engineer_profile' });
  }

  const defectCount = Math.max(0, Math.trunc(Number(body?.defectCount) || 0));
  const criticalCount = Math.max(0, Math.trunc(Number(body?.criticalCount) || 0));
  const resolvedCount = Math.max(0, Math.trunc(Number(body?.resolvedCount) || 0));

  const catalog = await loadCatalog(env.DB);
  const plan = accountPlan(wsRow.data, catalog, nowMs);
  // The engineer's own logo comes with «محترف»; otherwise a report keeps what it was issued with
  const brand =
    plan.tier === 'pro'
      ? { companyLogoDataUrl: wsRow.data.companyLogoDataUrl || '', companyName: wsRow.data.companyName || '' }
      : null;

  if (isFirstIssue) {
    const currentCredits = Number(wsRow.data.reportCredits || 0);
    if (!Number.isInteger(currentCredits) || plan.usableCredits < 1) {
      return json(402, {
        ok: false,
        error:
          plan.expiredMonthlyCredits > 0
            ? 'انتهت مدة تقارير باقتك. جدد الاشتراك أو اشترِ تقريرًا إضافيًا من «الاشتراك والرصيد».'
            : 'لا يوجد رصيد تقارير كافٍ للإصدار الأول. يرجى شحن الرصيد من صفحة الاشتراكات.',
        code: 'insufficient_credits',
      });
    }

    const reqCode = typeof body?.verifyCode === 'string' ? body.verifyCode.trim() : '';
    const verifyCode = STRONG_CODE_RE.test(reqCode)
      ? reqCode
      : `MDW-${crypto.randomUUID().replace(/-/g, '').toUpperCase().slice(0, 16)}`;

    const existingPub = await readDocRow(env.DB, `publicReports/${verifyCode}`);
    if (existingPub && (existingPub.data.workspaceId !== workspaceId || existingPub.data.reportId !== reportId)) {
      return json(409, { ok: false, error: 'verify_code_collision' });
    }

    const lockedIn = isPlainObject(body?.normalizedLocked) ? body.normalizedLocked : {};
    const normalizedLocked = {
      title: String(lockedIn.title ?? report.title ?? '').trim().slice(0, 180),
      propertyType: String(lockedIn.propertyType ?? report.propertyType ?? ''),
      city: String(lockedIn.city ?? report.city ?? ''),
      district: String(lockedIn.district ?? report.district ?? ''),
      deedNumber: String(lockedIn.deedNumber ?? report.deedNumber ?? ''),
      buildingAgeYears: Number(lockedIn.buildingAgeYears ?? report.buildingAgeYears) || 0,
      areaSqm: Number(lockedIn.areaSqm ?? report.areaSqm) || 0,
      clientName: String(lockedIn.clientName ?? report.clientName ?? ''),
      inspectionDate: String(lockedIn.inspectionDate ?? report.inspectionDate ?? ''),
    };

    const nextCredits = currentCredits - 1;
    const nextWsData = {
      ...wsRow.data,
      reportCredits: nextCredits,
      // The plan's reports go first: they end, the others don't
      ...(plan.monthlyCredits > 0 ? { monthlyCredits: plan.monthlyCredits - 1 } : {}),
      updatedAt: nowMs,
    };

    const nextReportData = {
      ...report,
      ...normalizedLocked,
      status: 'published',
      verifyCode,
      creditConsumed: true,
      revisionNumber: 1,
      firstIssuedAt: nowIso,
      lastReissuedAt: nowIso,
      engineerSnapshot: { ...engineerSnapshot, fullName: verifiedEngineerName },
      defectCount,
      criticalCount,
      resolvedCount,
      groupingMode: body?.groupingMode || report.groupingMode || 'room',
      inspectedCleanRooms: Array.isArray(body?.inspectedCleanRooms)
        ? body.inspectedCleanRooms
        : report.inspectedCleanRooms || [],
      updatedAt: nowMs,
    };

    delete nextReportData.stage; // an issued report counts as finished

    const pubInput = isPlainObject(body?.publicDocPayload) ? resolveSentinels(body.publicDocPayload, nowMs) : {};
    const publicDocData = {
      ...pubInput,
      verifyCode,
      reportId,
      workspaceId,
      ...normalizedLocked,
      revisionNumber: 1,
      firstIssuedAt: nowIso,
      lastReissuedAt: nowIso,
      engineerName: verifiedEngineerName,
      companyLogoDataUrl: brand?.companyLogoDataUrl || '',
      companyName: brand?.companyName || '',
      defectCount,
      criticalCount,
      resolvedCount,
      isValid: true,
      updatedAt: nowMs,
    };

    const publicVerifyData = {
      verifyCode,
      workspaceId,
      reportId,
      engineerName: verifiedEngineerName,
      firstIssuedAt: nowIso,
      isValid: true,
      updatedAt: nowMs,
    };

    const ledgerData = {
      workspaceId,
      reportId,
      type: 'initial_publish',
      delta: -1,
      description: String(body?.ledgerDescription || `أول إصدار للتقرير: ${normalizedLocked.title.slice(0, 80)} (${verifyCode})`).slice(0, 240),
      actorUid: authInfo.auth.uid,
      createdAt: nowMs,
    };

    const pubParsed = parseDocPath(`publicReports/${verifyCode}`);
    const pvParsed = parseDocPath(`publicVerifications/${verifyCode}`);
    const ledParsed = parseDocPath(`workspaces/${workspaceId}/creditLedger/${ledgerId}`);

    // Atomic guarded D1 batch: credits decrement + report lock + public docs + ledger
    const batchResults = await env.DB.batch([
      env.DB
        .prepare(
          `UPDATE docs SET data = ?, updated_at = ?
           WHERE path = ?
             AND CAST(json_extract(data, '$.reportCredits') AS INTEGER) = ?
             AND EXISTS (
               SELECT 1 FROM docs
               WHERE path = ? AND COALESCE(json_extract(data, '$.creditConsumed'), 0) = 0
             )`
        )
        .bind(JSON.stringify(nextWsData), nowMs, wsPath, currentCredits, repPath),
      env.DB
        .prepare(
          `UPDATE docs SET data = ?, updated_at = ?
           WHERE path = ?
             AND COALESCE(json_extract(data, '$.creditConsumed'), 0) = 0
             AND EXISTS (
               SELECT 1 FROM docs
               WHERE path = ? AND CAST(json_extract(data, '$.reportCredits') AS INTEGER) = ?
             )`
        )
        .bind(JSON.stringify(nextReportData), nowMs, repPath, wsPath, nextCredits),
      env.DB
        .prepare(
          `INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM docs
             WHERE path = ? AND json_extract(data, '$.creditConsumed') = 1 AND json_extract(data, '$.verifyCode') = ?
           )
           ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
        )
        .bind(
          pubParsed.path,
          pubParsed.parent,
          pubParsed.col,
          pubParsed.id,
          pubParsed.workspaceId,
          JSON.stringify(publicDocData),
          nowMs,
          nowMs,
          repPath,
          verifyCode
        ),
      env.DB
        .prepare(
          `INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM docs
             WHERE path = ? AND json_extract(data, '$.creditConsumed') = 1 AND json_extract(data, '$.verifyCode') = ?
           )
           ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
        )
        .bind(
          pvParsed.path,
          pvParsed.parent,
          pvParsed.col,
          pvParsed.id,
          pvParsed.workspaceId,
          JSON.stringify(publicVerifyData),
          nowMs,
          nowMs,
          repPath,
          verifyCode
        ),
      env.DB
        .prepare(
          `INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM docs
             WHERE path = ? AND json_extract(data, '$.creditConsumed') = 1 AND json_extract(data, '$.verifyCode') = ?
           )`
        )
        .bind(
          ledParsed.path,
          ledParsed.parent,
          ledParsed.col,
          ledParsed.id,
          ledParsed.workspaceId,
          JSON.stringify(ledgerData),
          nowMs,
          nowMs,
          repPath,
          verifyCode
        ),
    ]);

    if (!didWrite(batchResults[0]) || !didWrite(batchResults[1])) {
      return json(409, { ok: false, error: 'conflict_retry' });
    }

    return json(200, {
      ok: true,
      verifyCode,
      revisionNumber: 1,
      creditDeducted: 1,
      now: nowMs,
    });
  }

  // FREE RE-ISSUE: never touches workspace.reportCredits or locked client/property fields!
  const verifyCode = String(report.verifyCode || '').trim();
  if (!CODE_RE.test(verifyCode)) {
    return json(400, { ok: false, error: 'missing_verify_code' });
  }
  const waiting = unissuedVisit(wsRow.data, report, catalog, nowMs);
  if (waiting) {
    return json(402, {
      ok: false,
      error: `زيارة المراجعة رقم ${waiting.visitNumber || 1} لم تصدر بعد. أصدرها من «المتابعة» أولاً، ثم أعد إصدار التقرير.`,
      code: 'visit_not_issued',
    });
  }
  const nextRevision = (Number(report.revisionNumber) || 1) + 1;
  const firstIssuedAt = report.firstIssuedAt || nowIso;

  const [pubRow, pvRow] = await Promise.all([
    readDocRow(env.DB, `publicReports/${verifyCode}`),
    readDocRow(env.DB, `publicVerifications/${verifyCode}`),
  ]);

  const pubInput = isPlainObject(body?.publicDocPayload) ? resolveSentinels(body.publicDocPayload, nowMs) : {};
  const basePub = pubRow?.data || {
    verifyCode,
    reportId,
    workspaceId,
    title: report.title || '',
    propertyType: report.propertyType || '',
    city: report.city || '',
    district: report.district || '',
    deedNumber: report.deedNumber || '',
    buildingAgeYears: Number(report.buildingAgeYears) || 0,
    areaSqm: Number(report.areaSqm) || 0,
    clientName: report.clientName || '',
    inspectionDate: report.inspectionDate || '',
    firstIssuedAt,
  };

  // Preserve locked fields from existing publicReport / report — never overwrite them on re-issue
  const nextPublicData = {
    ...basePub,
    followUpDate: pubInput.followUpDate ?? report.followUpDate ?? '',
    groupingMode: pubInput.groupingMode ?? body?.groupingMode ?? report.groupingMode ?? 'room',
    inspectedCleanRooms: Array.isArray(pubInput.inspectedCleanRooms)
      ? pubInput.inspectedCleanRooms
      : report.inspectedCleanRooms || [],
    floorOrder: Array.isArray(pubInput.floorOrder) ? pubInput.floorOrder : report.floorOrder || [],
    roomOrder: Array.isArray(pubInput.roomOrder) ? pubInput.roomOrder : report.roomOrder || [],
    summaryNote: pubInput.summaryNote ?? report.summaryNote ?? '',
    reportTextDefaults: pubInput.reportTextDefaults ?? report.reportTextDefaults,
    followUpVisits: Array.isArray(pubInput.followUpVisits) ? pubInput.followUpVisits : report.followUpVisits || [],
    revisionNumber: nextRevision,
    lastReissuedAt: nowIso,
    engineerName: verifiedEngineerName,
    engineerSceNumber: engineerSnapshot.sceNumber ?? basePub.engineerSceNumber ?? '',
    engineerPhone: engineerSnapshot.phone ?? basePub.engineerPhone ?? '',
    engineerSpecialty: engineerSnapshot.specialty ?? basePub.engineerSpecialty ?? '',
    officeName: engineerSnapshot.officeName ?? basePub.officeName ?? '',
    ...(brand || {}),
    defectCount,
    criticalCount,
    resolvedCount,
    isValid: true,
    updatedAt: nowMs,
  };

  const nextPvData = pvRow
    ? { ...pvRow.data, isValid: true, updatedAt: nowMs }
    : {
        verifyCode,
        workspaceId,
        reportId,
        engineerName: verifiedEngineerName,
        firstIssuedAt,
        isValid: true,
        updatedAt: nowMs,
      };

  const nextReportData = {
    ...report,
    status: 'published',
    revisionNumber: nextRevision,
    lastReissuedAt: nowIso,
    engineerSnapshot: { ...engineerSnapshot, fullName: verifiedEngineerName },
    defectCount,
    criticalCount,
    resolvedCount,
    groupingMode: body?.groupingMode || report.groupingMode || 'room',
    inspectedCleanRooms: Array.isArray(body?.inspectedCleanRooms)
      ? body.inspectedCleanRooms
      : report.inspectedCleanRooms || [],
    updatedAt: nowMs,
  };
  delete nextReportData.withdrawnAt;
  delete nextReportData.stage; // an issued report counts as finished

  const ledgerData = {
    workspaceId,
    reportId,
    type: 'reissue_free',
    delta: 0,
    description: String(body?.ledgerDescription || `إعادة إصدار مجانية (الإصدار ${nextRevision}): ${(report.title || '').slice(0, 80)}`).slice(0, 240),
    actorUid: authInfo.auth.uid,
    createdAt: nowMs,
  };

  const pubParsed = parseDocPath(`publicReports/${verifyCode}`);
  const pvParsed = parseDocPath(`publicVerifications/${verifyCode}`);
  const repParsed = parseDocPath(repPath);
  const ledParsed = parseDocPath(`workspaces/${workspaceId}/creditLedger/${ledgerId}`);

  await env.DB.batch([
    upsertDocStmt(env.DB, pubParsed, nextPublicData, pubRow?.createdAt ?? nowMs, nowMs),
    upsertDocStmt(env.DB, pvParsed, nextPvData, pvRow?.createdAt ?? nowMs, nowMs),
    upsertDocStmt(env.DB, repParsed, nextReportData, repRow.createdAt ?? nowMs, nowMs),
    upsertDocStmt(env.DB, ledParsed, ledgerData, nowMs, nowMs),
  ]);

  return json(200, {
    ok: true,
    verifyCode,
    revisionNumber: nextRevision,
    creditDeducted: 0,
    now: nowMs,
  });
}

// ---- Issuing a review visit ---------------------------------------------------

/** The first time a review visit is handed over: free within «محترف», or one paid visit. Later copies cost nothing. */
async function handleRevisitIssue(body, authInfo, env) {
  if (!authInfo.auth?.emailVerified) return json(401, { ok: false, error: 'Missing or insufficient permissions.' });
  const [workspaceId, reportId, visitId] = ['workspaceId', 'reportId', 'visitId'].map((k) =>
    typeof body?.[k] === 'string' ? body[k].trim() : ''
  );
  if (![workspaceId, reportId, visitId].every((x) => SEG_RE.test(x))) return json(400, { ok: false, error: 'invalid_ids' });

  const nowMs = Date.now();
  const wsPath = `workspaces/${workspaceId}`;
  const repPath = `${wsPath}/reports/${reportId}`;
  const [wsRow, repRow, catalog] = await Promise.all([readDocRow(env.DB, wsPath), readDocRow(env.DB, repPath), loadCatalog(env.DB)]);
  const ctx = createRuleContext(env.DB, authInfo.auth, nowMs, [[wsPath, wsRow?.data ?? null]], null);
  if (!(await ctx.isMember(workspaceId)) && !(await ctx.isAdmin())) {
    return json(403, { ok: false, error: 'Missing or insufficient permissions.' });
  }
  const visit = repRow?.data.followUpVisits?.find?.((v) => v.id === visitId);
  if (!visit || !repRow.data.creditConsumed) return json(404, { ok: false, error: 'لم تُحفظ الزيارة على الخادم بعد. انتظر المزامنة ثم أعد المحاولة.' });

  const cost = revisitCost(wsRow.data, repRow.data, visitId, catalog, nowMs);
  if (cost === 'issued') return json(200, { ok: true, cost });
  if (cost === 'none') {
    return json(402, { ok: false, error: 'لا يوجد لديك رصيد زيارات مراجعة. اشترِ زيارة من «الاشتراك والرصيد».', code: 'no_visits' });
  }

  const free = cost === 'free';
  const report = {
    ...repRow.data,
    issuedVisits: { ...(repRow.data.issuedVisits || {}), [visitId]: { at: new Date(nowMs).toISOString(), free } },
    updatedAt: nowMs,
  };
  const ws = { ...wsRow.data, revisitCredits: (wsRow.data.revisitCredits || 0) - (free ? 0 : 1), updatedAt: nowMs };
  const led = parseDocPath(`${wsPath}/creditLedger/led_${nowMs.toString(36)}_${crypto.randomUUID().slice(0, 8)}`);
  const ledger = {
    workspaceId,
    reportId,
    type: 'revisit_issue',
    unit: 'revisit',
    delta: free ? 0 : -1,
    description: `زيارة مراجعة رقم ${visit.visitNumber || 1}${free ? ' (مجانية ضمن «محترف»)' : ''}: ${(report.title || '').slice(0, 80)}`,
    actorUid: authInfo.auth.uid,
    createdAt: nowMs,
  };
  // All or nothing, and only on what was read: two taps or two phones never pay twice
  const mine = `EXISTS (SELECT 1 FROM docs WHERE path = ? AND data = ?)`;
  const repJson = JSON.stringify(report);
  const res = await env.DB.batch([
    env.DB
      .prepare(`UPDATE docs SET data = ?, updated_at = ? WHERE path = ? AND updated_at = ? AND EXISTS (SELECT 1 FROM docs WHERE path = ? AND updated_at = ?)`)
      .bind(repJson, nowMs, repPath, repRow.updatedAt, wsPath, wsRow.updatedAt),
    env.DB
      .prepare(`UPDATE docs SET data = ?, updated_at = ? WHERE path = ? AND updated_at = ? AND ${mine}`)
      .bind(JSON.stringify(ws), nowMs, wsPath, wsRow.updatedAt, repPath, repJson),
    env.DB
      .prepare(
        `INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${mine}`
      )
      .bind(led.path, led.parent, led.col, led.id, led.workspaceId, JSON.stringify(ledger), nowMs, nowMs, repPath, repJson),
  ]);
  if (!didWrite(res[0])) return json(409, { ok: false, error: 'تغيّر التقرير أثناء الإصدار. أعد المحاولة.', code: 'conflict_retry' });
  return json(200, { ok: true, cost });
}

// ---- Deleted reports and withdrawn client reports ----------------------------

const TRASH_DAYS = 30;

/** Removes every stored photo and voice note of one report. */
async function deleteReportMedia(env, workspaceId, reportId) {
  const prefix = `ws/${workspaceId}/rep/${reportId}/`;
  for (;;) {
    // What is listed is deleted, so the next listing starts from the beginning again
    const page = await env.MEDIA.list({ prefix, limit: 1000 });
    if (!page.objects.length) return;
    await env.MEDIA.delete(page.objects.map((o) => o.key));
    if (!page.truncated) return;
  }
}

/**
 * trash / restore: a report leaves the lists and comes back whole.
 * withdraw / reinstate: closes the client's link and its verification code, or opens them again.
 * purge: deletes a trashed report for good. `auto` is the app's own clean-up after TRASH_DAYS.
 */
async function handleReportState(body, authInfo, env) {
  if (!authInfo.auth || !authInfo.auth.emailVerified) {
    return json(401, { ok: false, error: 'Missing or insufficient permissions.' });
  }
  const workspaceId = typeof body?.workspaceId === 'string' ? body.workspaceId.trim() : '';
  const reportId = typeof body?.reportId === 'string' ? body.reportId.trim() : '';
  const action = body?.action;
  if (!SEG_RE.test(workspaceId) || !SEG_RE.test(reportId)) return json(400, { ok: false, error: 'invalid_ids' });

  const nowMs = Date.now();
  const ctx = createRuleContext(env.DB, authInfo.auth, nowMs, null, null);
  if (!(await ctx.isOwner(workspaceId)) && !(await ctx.isAdmin())) {
    return json(403, { ok: false, error: 'Missing or insufficient permissions.' });
  }
  const repPath = `workspaces/${workspaceId}/reports/${reportId}`;
  const row = await readDocRow(env.DB, repPath);
  if (!row) return json(404, { ok: false, error: 'report_not_found' });
  const report = row.data;
  const save = (data) =>
    upsertDocStmt(env.DB, parseDocPath(repPath), { ...data, updatedAt: nowMs }, row.createdAt ?? nowMs, nowMs);
  const without = (field) => {
    const next = { ...report };
    delete next[field];
    return next;
  };
  const code = report.creditConsumed && CODE_RE.test(String(report.verifyCode || '')) ? report.verifyCode : '';

  if (action === 'trash') {
    await env.DB.batch([save({ ...report, trashedAt: new Date(nowMs).toISOString() })]);
    return json(200, { ok: true });
  }
  if (action === 'restore') {
    await env.DB.batch([save(without('trashedAt'))]);
    return json(200, { ok: true });
  }

  const pubRow = code ? await readDocRow(env.DB, `publicReports/${code}`) : null;

  if (action === 'withdraw' || action === 'reinstate') {
    if (!pubRow) return json(409, { ok: false, error: 'not_issued' });
    const isValid = action === 'reinstate';
    const pvRow = await readDocRow(env.DB, `publicVerifications/${code}`);
    const pv = pvRow?.data || {
      verifyCode: code,
      workspaceId,
      reportId,
      engineerName: pubRow.data.engineerName || '',
      firstIssuedAt: pubRow.data.firstIssuedAt || '',
    };
    await env.DB.batch([
      upsertDocStmt(env.DB, parseDocPath(`publicReports/${code}`), { ...pubRow.data, isValid, updatedAt: nowMs }, pubRow.createdAt ?? nowMs, nowMs),
      upsertDocStmt(env.DB, parseDocPath(`publicVerifications/${code}`), { ...pv, isValid, updatedAt: nowMs }, pvRow?.createdAt ?? nowMs, nowMs),
      save(isValid ? without('withdrawnAt') : { ...report, withdrawnAt: new Date(nowMs).toISOString() }),
    ]);
    return json(200, { ok: true });
  }

  if (action === 'purge') {
    const trashedMs = Date.parse(report.trashedAt || '');
    if (!trashedMs) return json(409, { ok: false, error: 'not_in_trash' });
    // The client still opens it: it has to be withdrawn first
    if (pubRow && pubRow.data.isValid !== false) return json(409, { ok: false, error: 'still_issued' });
    if (body?.auto) {
      // Withdrawn while already deleted: the full time starts from the withdrawal
      const from = Math.max(trashedMs, Date.parse(report.withdrawnAt || '') || 0);
      if (nowMs - from < TRASH_DAYS * 86400000) return json(409, { ok: false, error: 'too_early' });
      const later = await env.DB.prepare('SELECT 1 AS ok FROM docs WHERE (parent = ? OR path = ?) AND updated_at > ? LIMIT 1')
        .bind(repPath, repPath, from + 60000)
        .first();
      // Someone worked on it after it was deleted: only a person may decide
      if (later) return json(409, { ok: false, error: 'edited_since' });
    }
    // Another report may show this one's photos (its notes were copied there): then they stay
    const shared = await env.DB.prepare(
      "SELECT 1 AS ok FROM docs WHERE col = 'defects' AND parent NOT IN (?, ?) AND instr(data, ?) > 0 LIMIT 1"
    )
      .bind(repPath, `publicReports/${code}`, `/reports/${reportId}/`)
      .first();
    const stmts = [
      env.DB.prepare('DELETE FROM docs WHERE parent = ?').bind(repPath),
      env.DB.prepare('DELETE FROM docs WHERE path = ?').bind(repPath),
    ];
    // The verification code stays, so an old printed copy still reads as withdrawn
    if (pubRow) {
      stmts.push(
        env.DB.prepare('DELETE FROM docs WHERE parent = ?').bind(`publicReports/${code}`),
        env.DB.prepare('DELETE FROM docs WHERE path = ?').bind(`publicReports/${code}`)
      );
    }
    await env.DB.batch(stmts);
    await forgetReportChanges(env.DB, workspaceId, reportId);
    if (!shared && env.MEDIA) await deleteReportMedia(env, workspaceId, reportId);
    return json(200, { ok: true });
  }

  return json(400, { ok: false, error: 'invalid_action' });
}

// ---- Admin Credits (atomic adjust & payment approval) -----------------------

async function handleAdminCredits(body, authInfo, env) {
  const ctx = createRuleContext(env.DB, authInfo.auth, Date.now(), null, null);
  if (!(await ctx.isAdmin())) {
    return json(authInfo.auth ? 403 : 401, { ok: false, error: 'Missing or insufficient permissions.' });
  }

  const action = body?.action || 'adjust';
  const nowMs = Date.now();
  const workspaceId = typeof body?.workspaceId === 'string' ? body.workspaceId.trim() : '';
  if (!SEG_RE.test(workspaceId)) return json(400, { ok: false, error: 'invalid_workspace_id' });

  const wsPath = `workspaces/${workspaceId}`;
  const wsRow = await readDocRow(env.DB, wsPath);
  if (!wsRow) return json(404, { ok: false, error: 'workspace_not_found' });

  const ledgerId =
    typeof body?.ledgerId === 'string' && SEG_RE.test(body.ledgerId)
      ? body.ledgerId
      : `led_${nowMs.toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
  const ledParsed = parseDocPath(`workspaces/${workspaceId}/creditLedger/${ledgerId}`);
  const currentCredits = Math.max(0, Math.trunc(Number(wsRow.data.reportCredits) || 0));

  if (action === 'approve_payment') {
    const requestId = typeof body?.requestId === 'string' ? body.requestId.trim() : '';
    if (!SEG_RE.test(requestId)) return json(400, { ok: false, error: 'invalid_request_id' });

    const reqPath = `paymentRequests/${requestId}`;
    const reqRow = await readDocRow(env.DB, reqPath);
    if (!reqRow) return json(404, { ok: false, error: 'payment_request_not_found' });
    if (reqRow.data.status !== 'pending') {
      return json(409, { ok: false, error: 'payment_request_already_processed' });
    }

    const grantedCredits = Math.trunc(Number(body?.grantedCredits));
    if (!Number.isFinite(grantedCredits) || grantedCredits <= 0 || grantedCredits > 100000) {
      return json(400, { ok: false, error: 'invalid_granted_credits' });
    }

    const planId = String(body?.planId || reqRow.data.planId || '').slice(0, 80);
    const sold = (SEG_RE.test(planId) ? await readDocRow(env.DB, `plans/${planId}`) : null)?.data;
    const catalog = await loadCatalog(env.DB);
    const expired = sold?.unit === 'revisit' ? 0 : accountPlan(wsRow.data, catalog, nowMs).expiredMonthlyCredits;
    const planName = String(body?.planName || sold?.name || '').slice(0, 120);
    let change;
    if (sold?.tier) {
      change = { planId, planName, ...addPeriod(wsRow.data, catalog, sold.tier, grantedCredits, nowMs) };
    } else if (sold?.unit === 'revisit') {
      change = { revisitCredits: Math.max(0, Math.trunc(Number(wsRow.data.revisitCredits) || 0)) + grantedCredits };
    } else {
      // Reports that never end. What was left of a finished month is dropped here.
      change = {
        reportCredits: currentCredits - expired + grantedCredits,
        ...(expired ? { monthlyCredits: 0 } : {}),
        // Plans from before the two levels work as they did
        ...(sold?.unit || wsRow.data.monthlyCreditsExpireAt
          ? {}
          : { planId, planName, subscriptionExpiresAt: new Date(nowMs + PERIOD_MS).toISOString().slice(0, 10) }),
      };
    }
    const nextCredits = change.reportCredits ?? currentCredits;
    const nextReqData = {
      ...reqRow.data,
      status: 'approved',
      adminNote: String(body?.adminNote || '').slice(0, 500),
      updatedAt: nowMs,
    };
    const nextWsData = {
      ...wsRow.data,
      ...change,
      maxMembers: Math.max(
        Math.trunc(Number(wsRow.data.maxMembers) || 1),
        Math.trunc(Number(body?.maxMembers) || 1)
      ),
      updatedAt: nowMs,
    };
    const ledgerData = {
      workspaceId,
      reportId: '',
      type: 'purchase_approved',
      ...(sold?.unit === 'revisit' ? { unit: 'revisit' } : {}),
      delta: grantedCredits - expired,
      description: (
        String(body?.ledgerDescription || 'تأكيد حوالة بنكية') +
        (expired ? ` · انتهت مدة ${expired} من تقارير الفترة السابقة` : '')
      ).slice(0, 240),
      actorUid: authInfo.auth.uid,
      createdAt: nowMs,
    };

    const res = await env.DB.batch([
      env.DB
        .prepare(
          `UPDATE docs SET data = ?, updated_at = ?
           WHERE path = ? AND json_extract(data, '$.status') = 'pending'`
        )
        .bind(JSON.stringify(nextReqData), nowMs, reqPath),
      env.DB
        .prepare(
          `UPDATE docs SET data = ?, updated_at = ?
           WHERE path = ? AND EXISTS (
             SELECT 1 FROM docs WHERE path = ? AND json_extract(data, '$.status') = 'approved'
           )`
        )
        .bind(JSON.stringify(nextWsData), nowMs, wsPath, reqPath),
      env.DB
        .prepare(
          `INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM docs WHERE path = ? AND json_extract(data, '$.status') = 'approved'
           )`
        )
        .bind(
          ledParsed.path,
          ledParsed.parent,
          ledParsed.col,
          ledParsed.id,
          ledParsed.workspaceId,
          JSON.stringify(ledgerData),
          nowMs,
          nowMs,
          reqPath
        ),
    ]);

    if (!didWrite(res[0])) {
      return json(409, { ok: false, error: 'payment_request_already_processed' });
    }
    return json(200, { ok: true, reportCredits: nextCredits, grantedCredits, now: nowMs });
  }

  // The owner gives a period by hand, or ends one now
  if (action === 'grant_plan' || action === 'end_plan') {
    const catalog = await loadCatalog(env.DB);
    const tier = body?.tier === 'pro' ? 'pro' : 'basic';
    const reports = Math.min(1000, Math.max(0, Math.trunc(Number(body?.reports) || 0)));
    const now = accountPlan(wsRow.data, catalog, nowMs);
    const change =
      action === 'grant_plan'
        ? { planId: String(body?.planId || '').slice(0, 80), planName: String(body?.planName || '').slice(0, 120), ...addPeriod(wsRow.data, catalog, tier, reports, nowMs) }
        : { reportCredits: now.packCredits, monthlyCredits: 0, monthlyCreditsExpireAt: nowMs, proUntil: nowMs, subscriptionExpiresAt: '' };
    const ledger = {
      workspaceId,
      reportId: '',
      type: action === 'grant_plan' ? 'admin_adjustment' : 'monthly_expired',
      delta: change.reportCredits - currentCredits,
      description: action === 'grant_plan' ? `اشتراك من الإدارة: ${change.planName} حتى ${change.subscriptionExpiresAt}` : 'إنهاء الاشتراك من الإدارة',
      actorUid: authInfo.auth.uid,
      createdAt: nowMs,
    };
    await env.DB.batch([
      upsertDocStmt(env.DB, parseDocPath(wsPath), { ...wsRow.data, ...change, updatedAt: nowMs }, wsRow.createdAt ?? nowMs, nowMs),
      upsertDocStmt(env.DB, ledParsed, ledger, nowMs, nowMs),
    ]);
    return json(200, { ok: true, reportCredits: change.reportCredits, now: nowMs });
  }

  // Default action: 'adjust'
  const delta = Math.trunc(Number(body?.delta));
  if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 100000) {
    return json(400, { ok: false, error: 'invalid_delta' });
  }
  const reason = String(body?.reason || '').trim().slice(0, 240) || 'تعديل رصيد إداري من مالك المنصة';
  const nextCredits = Math.max(0, currentCredits + delta);
  const nextWsData = {
    ...wsRow.data,
    reportCredits: nextCredits,
    // The plan's reports stay a part of the total
    ...(wsRow.data.monthlyCredits ? { monthlyCredits: Math.min(wsRow.data.monthlyCredits, nextCredits) } : {}),
    updatedAt: nowMs,
  };
  const ledgerData = {
    workspaceId,
    reportId: '',
    type: 'admin_adjustment',
    delta,
    description: reason,
    actorUid: authInfo.auth.uid,
    createdAt: nowMs,
  };

  const wsParsed = parseDocPath(wsPath);
  await env.DB.batch([
    upsertDocStmt(env.DB, wsParsed, nextWsData, wsRow.createdAt ?? nowMs, nowMs),
    upsertDocStmt(env.DB, ledParsed, ledgerData, nowMs, nowMs),
  ]);

  return json(200, { ok: true, reportCredits: nextCredits, delta, now: nowMs });
}

// ---- Admin Bulk Import (idempotent, keeps newer updatedAt) ------------------

async function handleAdminImport(body, authInfo, env) {
  const ctx = createRuleContext(env.DB, authInfo.auth, Date.now(), null, null);
  if (!(await ctx.isAdmin())) {
    return json(authInfo.auth ? 403 : 401, { ok: false, error: 'Missing or insufficient permissions.' });
  }

  const docs = body?.docs;
  if (!Array.isArray(docs) || docs.length === 0 || docs.length > MAX_IMPORT_DOCS) {
    return json(400, { ok: false, error: 'docs_must_be_1_to_500' });
  }

  const nowMs = Date.now();
  const stmts = [];

  for (let i = 0; i < docs.length; i++) {
    const item = docs[i];
    if (!isPlainObject(item) || !isPlainObject(item.data)) {
      return json(400, { ok: false, error: `invalid_doc_at_${i}` });
    }
    const parsed = parseDocPath(item.path);
    if (!parsed) {
      return json(400, { ok: false, error: `invalid_path_at_${i}` });
    }
    const cleanData = resolveSentinels(item.data, nowMs);
    const updatedAt =
      typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
        ? Math.trunc(item.updatedAt)
        : typeof cleanData.updatedAt === 'number' && Number.isFinite(cleanData.updatedAt)
          ? Math.trunc(cleanData.updatedAt)
          : nowMs;
    const createdAt =
      typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
        ? Math.trunc(item.createdAt)
        : typeof cleanData.createdAt === 'number' && Number.isFinite(cleanData.createdAt)
          ? Math.trunc(cleanData.createdAt)
          : updatedAt;

    stmts.push(
      env.DB
        .prepare(
          `INSERT INTO docs (path, parent, col, id, workspace_id, data, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(path) DO UPDATE SET
             parent = excluded.parent,
             col = excluded.col,
             id = excluded.id,
             workspace_id = excluded.workspace_id,
             data = excluded.data,
             created_at = COALESCE(docs.created_at, excluded.created_at),
             updated_at = excluded.updated_at
           WHERE excluded.updated_at >= docs.updated_at`
        )
        .bind(
          parsed.path,
          parsed.parent,
          parsed.col,
          parsed.id,
          parsed.workspaceId,
          JSON.stringify(cleanData),
          createdAt,
          updatedAt
        )
    );
  }

  // Execute in chunks of 100 to stay well within SQLite/D1 per-batch limits
  const CHUNK = 100;
  let updated = 0;
  for (let i = 0; i < stmts.length; i += CHUNK) {
    const res = await env.DB.batch(stmts.slice(i, i + CHUNK));
    for (const r of res) {
      if (didWrite(r)) updated += 1;
    }
  }

  return json(200, { ok: true, received: docs.length, updated });
}

// ---- Main API Router --------------------------------------------------------

export async function handleApi(req, env) {
  if (!env.DB) {
    return json(503, { ok: false, error: 'database_not_configured' });
  }
  const method = req.method.toUpperCase();
  if (method !== 'POST') {
    return json(405, { ok: false, error: 'method_not_allowed' });
  }

  const contentLength = Number(req.headers.get('content-length') || '0');
  if (contentLength > MAX_BODY_BYTES) {
    return json(413, { ok: false, error: 'payload_too_large' });
  }

  let rawText;
  try {
    rawText = await req.text();
  } catch {
    return json(400, { ok: false, error: 'invalid_body' });
  }
  if (rawText.length > MAX_BODY_BYTES) {
    return json(413, { ok: false, error: 'payload_too_large' });
  }

  let body;
  try {
    body = rawText ? JSON.parse(rawText) : {};
  } catch {
    return json(400, { ok: false, error: 'invalid_json' });
  }

  const authInfo = await extractAuth(req, env);
  if (authInfo.error === 'auth_unavailable') {
    return json(503, { ok: false, error: 'auth_unavailable' });
  }

  const pathname = new URL(req.url).pathname;

  try {
    switch (pathname) {
      case '/api/rescue':
        return await handleRescue(body, authInfo, env);
      case '/api/db/versions':
        return await handleVersions(body, env);
      case '/api/db/get':
        return await handleGet(body, authInfo, env);
      case '/api/db/query':
        return await handleQuery(body, authInfo, env);
      case '/api/db/write':
        return await handleWrite(body, authInfo, env);
      case '/api/reports/issue':
        return await handleReportIssue(body, authInfo, env);
      case '/api/reports/revisit':
        return await handleRevisitIssue(body, authInfo, env);
      case '/api/reports/state':
        return await handleReportState(body, authInfo, env);
      case '/api/admin/credits':
        return await handleAdminCredits(body, authInfo, env);
      case '/api/admin/import':
        return await handleAdminImport(body, authInfo, env);
      case '/api/account/delete': {
        const ctx = createRuleContext(env.DB, authInfo.auth, Date.now(), null, null);
        return await handleAccountDelete(body, authInfo.auth, await ctx.isAdmin(), env);
      }
      default:
        return json(404, { ok: false, error: 'not_found' });
    }
  } catch (err) {
    console.error('Worker API error on', pathname, err);
    return json(500, { ok: false, error: 'internal_error' });
  }
}
