// Photos and voice notes live on Cloudflare R2 behind the app's own worker (worker/media.js).
// Firestore keeps only text: a defect still points at `media://<id>` like before.
//
// On hosts without the worker (AI Studio preview, localhost) the endpoint isn't there;
// uploads then report 'unsupported' and the caller falls back to the old Firestore media doc.

import { auth } from './firebase';

const UPLOAD_TIMEOUT_MS = 25000;
const READ_TIMEOUT_MS = 20000;
const MEMORY_CACHE_MAX = 120;

export type CloudUploadResult = 'ok' | 'unsupported';

export class CloudMediaError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(`media upload failed (${status} ${code})`);
    this.status = status;
    this.code = code;
  }
}

function privatePath(workspaceId: string, reportId: string, mediaId: string): string {
  return `/m/${encodeURIComponent(workspaceId)}/${encodeURIComponent(reportId)}/${encodeURIComponent(mediaId)}`;
}

async function withTimeout(input: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function idToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

function isOurJson(res: Response): boolean {
  return (res.headers.get('content-type') || '').includes('application/json');
}

/** Uploads one photo/voice clip. Throws on a real failure so the caller keeps it queued. */
export async function uploadMediaToCloud(
  workspaceId: string,
  reportId: string,
  mediaId: string,
  blob: Blob,
  fileName?: string
): Promise<CloudUploadResult> {
  const token = await idToken();
  if (!token) throw new CloudMediaError(401, 'signed_out');
  const qs = fileName ? `?name=${encodeURIComponent(fileName.slice(0, 160))}` : '';
  const res = await withTimeout(
    privatePath(workspaceId, reportId, mediaId) + qs,
    {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': blob.type || 'image/webp' },
      body: blob,
    },
    UPLOAD_TIMEOUT_MS
  );
  if (!isOurJson(res)) return 'unsupported';
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (res.ok && body?.ok) return 'ok';
  if (res.status === 503 && body?.error === 'storage_not_configured') return 'unsupported';
  throw new CloudMediaError(res.status, body?.error || 'error');
}

/** true / false, or null when it can't tell (offline, no worker, signed out). */
export async function cloudMediaExists(
  workspaceId: string,
  reportId: string,
  mediaId: string
): Promise<boolean | null> {
  const token = await idToken();
  if (!token) return null;
  try {
    const res = await withTimeout(
      privatePath(workspaceId, reportId, mediaId),
      { method: 'HEAD', headers: { authorization: `Bearer ${token}` } },
      READ_TIMEOUT_MS
    );
    if (res.status === 404) return false;
    const type = res.headers.get('content-type') || '';
    if (res.ok && (type.startsWith('image/') || type.startsWith('audio/'))) return true;
    return null;
  } catch {
    return null;
  }
}

/** Stored size in bytes, 0 when missing, or null when it can't tell. Used by the move tool. */
export async function cloudMediaSize(
  workspaceId: string,
  reportId: string,
  mediaId: string
): Promise<number | null> {
  const token = await idToken();
  if (!token) return null;
  try {
    const res = await withTimeout(
      privatePath(workspaceId, reportId, mediaId),
      { method: 'HEAD', headers: { authorization: `Bearer ${token}` } },
      READ_TIMEOUT_MS
    );
    if (res.status === 404) return 0;
    if (!res.ok) return null;
    const len = Number(res.headers.get('x-media-size') || res.headers.get('content-length') || '');
    return Number.isFinite(len) ? len : null;
  } catch {
    return null;
  }
}

const memoryCache = new Map<string, string>();

function remember(key: string, dataUrl: string) {
  memoryCache.delete(key);
  memoryCache.set(key, dataUrl);
  while (memoryCache.size > MEMORY_CACHE_MAX) {
    const oldest = memoryCache.keys().next().value;
    if (oldest === undefined) break;
    memoryCache.delete(oldest);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function readAsDataUrl(path: string, headers: Record<string, string>): Promise<string | null> {
  const hit = memoryCache.get(path);
  if (hit) return hit;
  try {
    const res = await withTimeout(path, { method: 'GET', headers }, READ_TIMEOUT_MS);
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || '';
    if (!type.startsWith('image/') && !type.startsWith('audio/')) return null; // e.g. SPA index.html
    const dataUrl = await blobToDataUrl(await res.blob());
    if (!dataUrl.startsWith('data:')) return null;
    remember(path, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

/** The photo as a data URL from R2, or null (not there yet, offline, no worker, signed out). */
export async function fetchCloudMediaDataUrl(
  workspaceId: string,
  reportId: string,
  mediaId: string
): Promise<string | null> {
  const path = privatePath(workspaceId, reportId, mediaId);
  const hit = memoryCache.get(path);
  if (hit) return hit;
  const token = await idToken();
  if (!token) return null;
  return readAsDataUrl(path, { authorization: `Bearer ${token}` });
}

/** Client report link (no sign-in): the photo as a data URL from R2, or null. */
export async function fetchPublicMediaDataUrl(verifyCode: string, mediaId: string): Promise<string | null> {
  return readAsDataUrl(`/m/pub/${encodeURIComponent(verifyCode)}/${encodeURIComponent(mediaId)}`, {});
}
