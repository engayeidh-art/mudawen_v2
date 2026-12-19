// مدوّن — Cloudflare D1 client with Firestore-compatible API, IndexedDB cache,
// FIFO offline write outbox, optimistic local updates, and smart polling.

import { auth } from './firebase';

// ==================== TYPES & COMPATIBLE CLASSES ====================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DocumentData = { [field: string]: any };
export type WhereFilterOp = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'array-contains' | 'in';
export type OrderByDirection = 'asc' | 'desc';
export type Unsubscribe = () => void;

export interface SnapshotMetadata {
  hasPendingWrites: boolean;
  fromCache: boolean;
}

export interface SnapshotListenOptions {
  includeMetadataChanges?: boolean;
}

export interface SetOptions {
  merge?: boolean;
}

export class Timestamp {
  readonly seconds: number;
  readonly nanoseconds: number;
  private readonly _ms: number;

  constructor(seconds: number, nanoseconds = 0) {
    this.seconds = Math.floor(seconds);
    this.nanoseconds = Math.floor(nanoseconds);
    this._ms = this.seconds * 1000 + Math.floor(this.nanoseconds / 1_000_000);
  }

  static fromMillis(ms: number): Timestamp {
    const safe = Number.isFinite(ms) ? Math.trunc(ms) : Date.now();
    const secs = Math.floor(safe / 1000);
    const nanos = (safe - secs * 1000) * 1_000_000;
    return new Timestamp(secs, nanos);
  }

  static fromDate(date: Date): Timestamp {
    return Timestamp.fromMillis(date.getTime());
  }

  static now(): Timestamp {
    return Timestamp.fromMillis(Date.now());
  }

  toDate(): Date {
    return new Date(this._ms);
  }

  toMillis(): number {
    return this._ms;
  }

  valueOf(): number {
    return this._ms;
  }

  toJSON(): number {
    return this._ms;
  }

  isEqual(other: Timestamp): boolean {
    return other instanceof Timestamp && other._ms === this._ms;
  }
}

export interface DbInstance {
  readonly kind: 'd1';
}

export const db: DbInstance = { kind: 'd1' };

export interface DocumentReference<T = DocumentData> {
  readonly type: 'document';
  readonly path: string;
  readonly id: string;
  readonly parentPath: string;
  readonly col: string;
  readonly _phantom?: T;
}

export interface CollectionReference<T = DocumentData> {
  readonly type: 'collection';
  readonly path: string;
  readonly id: string;
  readonly parentPath: string;
  readonly _phantom?: T;
}

export type QueryConstraint =
  | { kind: 'where'; field: string; op: WhereFilterOp; value: unknown }
  | { kind: 'orderBy'; field: string; dir: OrderByDirection }
  | { kind: 'limit'; count: number }
  | { kind: 'startAfter'; cursor: DocumentSnapshot | unknown[] };

export interface Query<T = DocumentData> {
  readonly type: 'query';
  readonly path: string;
  readonly constraints: QueryConstraint[];
  readonly _phantom?: T;
}

export interface DocumentSnapshot<T = DocumentData> {
  readonly id: string;
  readonly ref: DocumentReference<T>;
  readonly metadata: SnapshotMetadata;
  exists(): boolean;
  data(): T | undefined;
}

export interface QueryDocumentSnapshot<T = DocumentData> extends DocumentSnapshot<T> {
  exists(): true;
  data(): T;
}

export interface QuerySnapshot<T = DocumentData> {
  readonly docs: QueryDocumentSnapshot<T>[];
  readonly size: number;
  readonly empty: boolean;
  readonly metadata: SnapshotMetadata;
  forEach(cb: (doc: QueryDocumentSnapshot<T>) => void): void;
}

// ==================== SENTINELS & PATH BUILDERS ====================

const SERVER_TIMESTAMP_SENTINEL = Object.freeze({ __serverTimestamp: true });
const DOCUMENT_ID_FIELD = '__name__';
const TIMESTAMP_FIELD_NAMES = new Set(['createdAt', 'updatedAt', 'joinedAt']);

export function serverTimestamp(): unknown {
  return SERVER_TIMESTAMP_SENTINEL;
}

export function documentId(): string {
  return DOCUMENT_ID_FIELD;
}

function generateAutoId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(20);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

function normalizeSegments(parts: string[]): string[] {
  const out: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    for (const seg of part.split('/')) {
      if (seg) out.push(seg);
    }
  }
  return out;
}

function makeDocRef<T = DocumentData>(segments: string[]): DocumentReference<T> {
  const path = segments.join('/');
  const id = segments[segments.length - 1] || '';
  const col = segments[segments.length - 2] || '';
  const parentPath = segments.length > 2 ? segments.slice(0, -2).join('/') : '';
  return { type: 'document', path, id, parentPath, col };
}

function makeColRef<T = DocumentData>(segments: string[]): CollectionReference<T> {
  const path = segments.join('/');
  const id = segments[segments.length - 1] || '';
  const parentPath = segments.length > 1 ? segments.slice(0, -1).join('/') : '';
  return { type: 'collection', path, id, parentPath };
}

export function doc<T = DocumentData>(
  ref: DbInstance | CollectionReference<T> | DocumentReference<unknown>,
  ...pathSegments: string[]
): DocumentReference<T> {
  if ('type' in ref && ref.type === 'collection') {
    const extra = normalizeSegments(pathSegments);
    const segs = normalizeSegments([ref.path, ...(extra.length > 0 ? extra : [generateAutoId()])]);
    return makeDocRef<T>(segs);
  }
  if ('type' in ref && ref.type === 'document') {
    const segs = normalizeSegments([ref.path, ...pathSegments]);
    return makeDocRef<T>(segs);
  }
  const segs = normalizeSegments(pathSegments);
  return makeDocRef<T>(segs);
}

export function collection<T = DocumentData>(
  ref: DbInstance | DocumentReference<unknown> | CollectionReference<unknown>,
  ...pathSegments: string[]
): CollectionReference<T> {
  if ('type' in ref) {
    const segs = normalizeSegments([ref.path, ...pathSegments]);
    return makeColRef<T>(segs);
  }
  const segs = normalizeSegments(pathSegments);
  return makeColRef<T>(segs);
}

export function where(fieldPath: string, opStr: WhereFilterOp, value: unknown): QueryConstraint {
  return { kind: 'where', field: fieldPath, op: opStr, value: serializeValue(value) };
}

export function orderBy(fieldPath: string, directionStr: OrderByDirection = 'asc'): QueryConstraint {
  return { kind: 'orderBy', field: fieldPath, dir: directionStr };
}

export function limit(n: number): QueryConstraint {
  return { kind: 'limit', count: n };
}

export function startAfter(...args: unknown[]): QueryConstraint {
  if (args.length === 1 && isDocSnapshot(args[0])) {
    return { kind: 'startAfter', cursor: args[0] };
  }
  return { kind: 'startAfter', cursor: args.map(serializeValue) };
}

export function query<T = DocumentData>(
  target: CollectionReference<T> | Query<T>,
  ...constraints: QueryConstraint[]
): Query<T> {
  if (target.type === 'query') {
    return {
      type: 'query',
      path: target.path,
      constraints: [...target.constraints, ...constraints],
    };
  }
  return {
    type: 'query',
    path: target.path,
    constraints,
  };
}

function isDocSnapshot(v: unknown): v is DocumentSnapshot {
  return (
    v !== null &&
    typeof v === 'object' &&
    typeof (v as DocumentSnapshot).exists === 'function' &&
    typeof (v as DocumentSnapshot).data === 'function' &&
    typeof (v as DocumentSnapshot).id === 'string'
  );
}

// ==================== SERIALIZATION & TIMESTAMP REVIVAL ====================

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Timestamp) && !(v instanceof Date);
}

function serializeValue(val: unknown): unknown {
  if (val === undefined || val === null) return val;
  if (val === SERVER_TIMESTAMP_SENTINEL) return { __serverTimestamp: true };
  if (val instanceof Timestamp) return val.toMillis();
  if (val instanceof Date) return val.getTime();
  if (Array.isArray(val)) return val.map(serializeValue);
  if (isPlainObject(val)) {
    if (val.__serverTimestamp === true && Object.keys(val).length === 1) {
      return { __serverTimestamp: true };
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function resolveLocalSentinels(val: unknown, nowMs: number): unknown {
  if (val === undefined || val === null) return val;
  if (Array.isArray(val)) return val.map((x) => resolveLocalSentinels(x, nowMs));
  if (isPlainObject(val)) {
    if (val.__serverTimestamp === true && Object.keys(val).length === 1) {
      return nowMs;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = resolveLocalSentinels(v, nowMs);
    }
    return out;
  }
  return val;
}

function reviveTimestamps(val: unknown, keyName?: string): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'number' && keyName && TIMESTAMP_FIELD_NAMES.has(keyName) && Number.isFinite(val)) {
    return Timestamp.fromMillis(val);
  }
  if (Array.isArray(val)) {
    return val.map((x) => reviveTimestamps(x));
  }
  if (isPlainObject(val)) {
    if (typeof val.__ts === 'number' && Object.keys(val).length === 1) {
      return Timestamp.fromMillis(val.__ts);
    }
    if (
      typeof val.seconds === 'number' &&
      typeof val.nanoseconds === 'number' &&
      Object.keys(val).length === 2
    ) {
      return new Timestamp(val.seconds, val.nanoseconds);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = reviveTimestamps(v, k);
    }
    return out;
  }
  return val;
}

function deepClone<T>(v: T): T {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(deepClone) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    out[k] = deepClone(val);
  }
  return out as T;
}

function setNestedField(target: Record<string, unknown>, dottedKey: string, value: unknown): void {
  if (!dottedKey.includes('.')) {
    target[dottedKey] = value;
    return;
  }
  const parts = dottedKey.split('.');
  let cur: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (p === '__proto__' || p === 'constructor' || p === 'prototype') return;
    if (!isPlainObject(cur[p])) cur[p] = {};
    cur = cur[p] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1];
  if (last === '__proto__' || last === 'constructor' || last === 'prototype') return;
  cur[last] = value;
}

// ==================== INDEXEDDB CACHE & WRITE OUTBOX ====================

const IDB_NAME = 'mudawen_d1_offline_v1';
const IDB_VERSION = 1;
const STORE_DOCS = 'docs';
const STORE_QUERIES = 'queries';
const STORE_OUTBOX = 'outbox';

interface CachedDocRecord {
  path: string;
  colPath: string;
  id: string;
  data: DocumentData | null; // null represents known non-existent / deleted
  createdAt?: number | null;
  updatedAt?: number | null;
}

interface CachedQueryRecord {
  key: string;
  colPath: string;
  docPaths: string[];
  updatedAt: number;
}

interface WireOp {
  type: 'set' | 'merge' | 'update' | 'delete';
  path: string;
  data?: DocumentData;
}

interface OutboxItem {
  seq?: number;
  ops: WireOp[];
  createdAt: number;
}

let idbPromise: Promise<IDBDatabase | null> | null = null;
const memDocs = new Map<string, CachedDocRecord>();
const memQueries = new Map<string, CachedQueryRecord>();
const pendingPathCounts = new Map<string, number>();

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const idb = req.result;
        if (!idb.objectStoreNames.contains(STORE_DOCS)) {
          const docStore = idb.createObjectStore(STORE_DOCS, { keyPath: 'path' });
          docStore.createIndex('colPath', 'colPath', { unique: false });
        }
        if (!idb.objectStoreNames.contains(STORE_QUERIES)) {
          idb.createObjectStore(STORE_QUERIES, { keyPath: 'key' });
        }
        if (!idb.objectStoreNames.contains(STORE_OUTBOX)) {
          idb.createObjectStore(STORE_OUTBOX, { keyPath: 'seq', autoIncrement: true });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

function getColPathFromDocPath(docPath: string): string {
  const idx = docPath.lastIndexOf('/');
  return idx > 0 ? docPath.slice(0, idx) : '';
}

function getIdFromDocPath(docPath: string): string {
  const idx = docPath.lastIndexOf('/');
  return idx >= 0 ? docPath.slice(idx + 1) : docPath;
}

async function idbGetDoc(path: string): Promise<CachedDocRecord | null> {
  if (memDocs.has(path)) return memDocs.get(path) || null;
  const idb = await openCacheDb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_DOCS, 'readonly');
      const req = tx.objectStore(STORE_DOCS).get(path);
      req.onsuccess = () => {
        const rec = (req.result as CachedDocRecord | undefined) || null;
        if (rec) memDocs.set(path, rec);
        resolve(rec);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutDoc(rec: CachedDocRecord): Promise<void> {
  memDocs.set(rec.path, rec);
  const idb = await openCacheDb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_DOCS, 'readwrite');
      tx.objectStore(STORE_DOCS).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGetDocsByCol(colPath: string): Promise<CachedDocRecord[]> {
  const idb = await openCacheDb();
  const byPath = new Map<string, CachedDocRecord>();
  if (idb) {
    const idbRows = await new Promise<CachedDocRecord[]>((resolve) => {
      try {
        const tx = idb.transaction(STORE_DOCS, 'readonly');
        const idx = tx.objectStore(STORE_DOCS).index('colPath');
        const req = idx.getAll(colPath);
        req.onsuccess = () => resolve((req.result as CachedDocRecord[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const r of idbRows) {
      byPath.set(r.path, r);
      if (!memDocs.has(r.path)) memDocs.set(r.path, r);
    }
  }
  for (const r of memDocs.values()) {
    if (r.colPath === colPath) byPath.set(r.path, r);
  }
  return Array.from(byPath.values());
}

async function idbGetQuery(key: string): Promise<CachedQueryRecord | null> {
  if (memQueries.has(key)) return memQueries.get(key) || null;
  const idb = await openCacheDb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_QUERIES, 'readonly');
      const req = tx.objectStore(STORE_QUERIES).get(key);
      req.onsuccess = () => {
        const rec = (req.result as CachedQueryRecord | undefined) || null;
        if (rec) memQueries.set(key, rec);
        resolve(rec);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutQuery(rec: CachedQueryRecord): Promise<void> {
  memQueries.set(rec.key, rec);
  const idb = await openCacheDb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_QUERIES, 'readwrite');
      tx.objectStore(STORE_QUERIES).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGetAllOutbox(): Promise<OutboxItem[]> {
  const idb = await openCacheDb();
  if (!idb) return [];
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_OUTBOX, 'readonly');
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => {
        const list = ((req.result as OutboxItem[]) || []).sort((a, b) => (a.seq || 0) - (b.seq || 0));
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbAddOutbox(item: Omit<OutboxItem, 'seq'>): Promise<number> {
  const idb = await openCacheDb();
  if (!idb) return Date.now() + Math.random();
  return new Promise((resolve, reject) => {
    try {
      const tx = idb.transaction(STORE_OUTBOX, 'readwrite');
      const req = tx.objectStore(STORE_OUTBOX).add(item);
      req.onsuccess = () => resolve(Number(req.result));
      req.onerror = () => reject(req.error || new Error('outbox_add_failed'));
    } catch (err) {
      reject(err);
    }
  });
}

async function idbDeleteOutbox(seq: number): Promise<void> {
  const idb = await openCacheDb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).delete(seq);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function addPendingPaths(ops: WireOp[]): void {
  for (const op of ops) {
    pendingPathCounts.set(op.path, (pendingPathCounts.get(op.path) || 0) + 1);
  }
}

function removePendingPaths(ops: WireOp[]): void {
  for (const op of ops) {
    const next = (pendingPathCounts.get(op.path) || 0) - 1;
    if (next <= 0) pendingPathCounts.delete(op.path);
    else pendingPathCounts.set(op.path, next);
  }
}

function hasPendingForPath(path: string): boolean {
  return (pendingPathCounts.get(path) || 0) > 0;
}

function hasPendingForCol(colPath: string): boolean {
  const prefix = colPath + '/';
  for (const [p, count] of pendingPathCounts.entries()) {
    if (count > 0 && p.startsWith(prefix) && !p.slice(prefix.length).includes('/')) {
      return true;
    }
  }
  return false;
}

// ==================== NETWORK & WORKER API TRANSPORT ====================

class ApiHttpError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let networkDisabled = false;

async function getBearerToken(forceRefresh = false): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function callWorkerApi<T = Record<string, unknown>>(
  endpoint: string,
  payload: Record<string, unknown>
): Promise<T> {
  if (networkDisabled || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    throw new TypeError('Failed to fetch: offline');
  }

  const doFetch = async (forceRefresh: boolean): Promise<Response> => {
    const token = await getBearerToken(forceRefresh);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  };

  let res = await doFetch(false);
  if (res.status === 401 && auth.currentUser) {
    res = await doFetch(true);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new ApiHttpError(res.status || 503, `Unexpected API response (${res.status})`);
  }

  const body = (await res.json()) as { ok?: boolean; error?: string; code?: string } & T;
  if (!res.ok || body.ok === false) {
    throw new ApiHttpError(res.status, body.error || `HTTP ${res.status}`, body.code);
  }
  return body;
}

function isTransientError(err: unknown): boolean {
  if (networkDisabled) return true;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof ApiHttpError) {
    return err.status >= 500 || err.status === 429 || err.status === 408;
  }
  return true; // TypeError / network drop / abort
}

// ==================== SNAPSHOT BUILDERS & LOCAL QUERY ENGINE ====================

function makeDocSnapshot<T = DocumentData>(
  ref: DocumentReference<T>,
  rawData: DocumentData | null,
  fromCache: boolean
): DocumentSnapshot<T> {
  const revived = rawData !== null ? (reviveTimestamps(rawData) as T) : undefined;
  const meta: SnapshotMetadata = {
    hasPendingWrites: hasPendingForPath(ref.path),
    fromCache,
  };
  return {
    id: ref.id,
    ref,
    metadata: meta,
    exists: () => revived !== undefined,
    data: () => revived,
  };
}

function makeQueryDocSnapshot<T = DocumentData>(
  path: string,
  rawData: DocumentData,
  fromCache: boolean
): QueryDocumentSnapshot<T> {
  const ref = makeDocRef<T>(path.split('/'));
  const revived = reviveTimestamps(rawData) as T;
  const meta: SnapshotMetadata = {
    hasPendingWrites: hasPendingForPath(path),
    fromCache,
  };
  return {
    id: ref.id,
    ref,
    metadata: meta,
    exists: () => true,
    data: () => revived,
  };
}

function makeQuerySnapshot<T = DocumentData>(
  colPath: string,
  rows: Array<{ path: string; data: DocumentData }>,
  fromCache: boolean
): QuerySnapshot<T> {
  const docs = rows.map((r) => makeQueryDocSnapshot<T>(r.path, r.data, fromCache));
  const hasPending = hasPendingForCol(colPath) || docs.some((d) => d.metadata.hasPendingWrites);
  return {
    docs,
    size: docs.length,
    empty: docs.length === 0,
    metadata: { hasPendingWrites: hasPending, fromCache },
    forEach: (cb) => docs.forEach(cb),
  };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (typeof a === 'object') {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const ak = Object.keys(ao);
    const bk = Object.keys(bo);
    if (ak.length !== bk.length) return false;
    for (const k of ak) {
      if (!Object.prototype.hasOwnProperty.call(bo, k)) return false;
      if (!deepEqual(ao[k], bo[k])) return false;
    }
    return true;
  }
  return false;
}

function getRawFieldValue(row: { id: string; data: DocumentData }, field: string): unknown {
  if (field === DOCUMENT_ID_FIELD) return row.id;
  if (!field.includes('.')) return row.data[field];
  const parts = field.split('.');
  let cur: unknown = row.data;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

function normalizeQuerySpec(target: CollectionReference<unknown> | Query<unknown>) {
  const constraints = target.type === 'query' ? target.constraints : [];
  const wheres: Array<{ field: string; op: WhereFilterOp; value: unknown }> = [];
  const orderBys: Array<{ field: string; dir: OrderByDirection }> = [];
  let limitCount: number | null = null;
  let startAfterCursor: DocumentSnapshot | unknown[] | null = null;

  for (const c of constraints) {
    if (c.kind === 'where') wheres.push({ field: c.field, op: c.op, value: c.value });
    else if (c.kind === 'orderBy') orderBys.push({ field: c.field, dir: c.dir });
    else if (c.kind === 'limit') limitCount = c.count;
    else if (c.kind === 'startAfter') startAfterCursor = c.cursor;
  }

  let startAfterPayload: { id?: string; values?: unknown[] } | undefined;
  if (startAfterCursor) {
    if (isDocSnapshot(startAfterCursor)) {
      const snapData = serializeValue(startAfterCursor.data() || {}) as DocumentData;
      const values = orderBys.map((o) =>
        getRawFieldValue({ id: startAfterCursor.id, data: snapData }, o.field)
      );
      startAfterPayload = { id: startAfterCursor.id, values };
    } else if (Array.isArray(startAfterCursor)) {
      startAfterPayload = { values: startAfterCursor };
    }
  }

  const key = JSON.stringify({
    path: target.path,
    where: wheres,
    orderBy: orderBys,
    limit: limitCount,
    startAfter: startAfterPayload || null,
  });

  return {
    colPath: target.path,
    wheres,
    orderBys,
    limitCount,
    startAfterPayload,
    key,
  };
}

function filterAndSortRows(
  rows: Array<{ path: string; id: string; data: DocumentData }>,
  spec: ReturnType<typeof normalizeQuerySpec>
): Array<{ path: string; id: string; data: DocumentData }> {
  let out = rows.filter((r) =>
    spec.wheres.every((w) => {
      const val = getRawFieldValue(r, w.field);
      switch (w.op) {
        case '==':
          return deepEqual(val, w.value);
        case '!=':
          return !deepEqual(val, w.value);
        case '<':
          return val !== undefined && val !== null && compareValues(val, w.value) < 0;
        case '<=':
          return val !== undefined && val !== null && compareValues(val, w.value) <= 0;
        case '>':
          return val !== undefined && val !== null && compareValues(val, w.value) > 0;
        case '>=':
          return val !== undefined && val !== null && compareValues(val, w.value) >= 0;
        case 'array-contains':
          return Array.isArray(val) && val.some((x) => deepEqual(x, w.value));
        case 'in':
          return Array.isArray(w.value) && w.value.some((x) => deepEqual(val, x));
        default:
          return false;
      }
    })
  );

  if (spec.orderBys.length > 0) {
    out = out.slice().sort((a, b) => {
      for (const o of spec.orderBys) {
        const cmp = compareValues(getRawFieldValue(a, o.field), getRawFieldValue(b, o.field));
        if (cmp !== 0) return o.dir === 'desc' ? -cmp : cmp;
      }
      return a.id.localeCompare(b.id);
    });
  } else {
    out = out.slice().sort((a, b) => a.id.localeCompare(b.id));
  }

  if (spec.startAfterPayload) {
    const cursorId = spec.startAfterPayload.id;
    const cursorVals = spec.startAfterPayload.values;
    if (spec.orderBys.length > 0 && Array.isArray(cursorVals) && cursorVals.length === spec.orderBys.length) {
      out = out.filter((r) => {
        for (let i = 0; i < spec.orderBys.length; i++) {
          const o = spec.orderBys[i];
          const cmp = compareValues(getRawFieldValue(r, o.field), cursorVals[i]);
          if (cmp !== 0) return o.dir === 'desc' ? cmp < 0 : cmp > 0;
        }
        return cursorId ? r.id.localeCompare(cursorId) > 0 : false;
      });
    } else if (cursorId) {
      const idx = out.findIndex((r) => r.id === cursorId);
      if (idx >= 0) out = out.slice(idx + 1);
    }
  }

  if (spec.limitCount !== null && out.length > spec.limitCount) {
    out = out.slice(0, spec.limitCount);
  }
  return out;
}

// ==================== OUTBOX REPLAY ENGINE ====================

const outboxWaiters = new Map<number, { resolve: () => void; reject: (err: unknown) => void }>();
let flushPromise: Promise<void> | null = null;
let outboxHydrated = false;

async function hydrateOutboxPendingCounts(): Promise<void> {
  if (outboxHydrated) return;
  outboxHydrated = true;
  const items = await idbGetAllOutbox();
  for (const item of items) {
    addPendingPaths(item.ops);
  }
  if (items.length > 0 && !networkDisabled && (typeof navigator === 'undefined' || navigator.onLine)) {
    void flushOutbox();
  }
}

export async function flushOutbox(): Promise<void> {
  if (flushPromise) return flushPromise;
  flushPromise = (async () => {
    try {
      await hydrateOutboxPendingCounts();
      if (networkDisabled || (typeof navigator !== 'undefined' && !navigator.onLine)) return;

      const items = await idbGetAllOutbox();
      if (items.length === 0) return;

      const flushedPaths = new Set<string>();
      for (const item of items) {
        if (networkDisabled || (typeof navigator !== 'undefined' && !navigator.onLine)) break;
        const seq = item.seq!;
        try {
          await callWorkerApi('/api/db/write', { ops: item.ops });
          await idbDeleteOutbox(seq);
          removePendingPaths(item.ops);
          for (const op of item.ops) flushedPaths.add(op.path);
          const waiter = outboxWaiters.get(seq);
          if (waiter) {
            outboxWaiters.delete(seq);
            waiter.resolve();
          }
        } catch (err) {
          if (isTransientError(err)) {
            // Stop FIFO replay until connectivity/server recovers
            break;
          }
          // Permanent 4xx rejection (e.g. security rules denied): drop from outbox and surface error
          await idbDeleteOutbox(seq);
          removePendingPaths(item.ops);
          for (const op of item.ops) flushedPaths.add(op.path);
          const waiter = outboxWaiters.get(seq);
          if (waiter) {
            outboxWaiters.delete(seq);
            waiter.reject(err);
          }
        }
      }

      if (flushedPaths.size > 0) {
        notifyListenersForPaths(flushedPaths, true);
      }
    } finally {
      flushPromise = null;
    }
  })();
  return flushPromise;
}

async function enqueueAndCommitOps(ops: WireOp[]): Promise<void> {
  await hydrateOutboxPendingCounts();
  const nowMs = Date.now();
  const touchedPaths = new Set<string>();

  // 1. Apply optimistic local cache mutations immediately
  for (const op of ops) {
    touchedPaths.add(op.path);
    const colPath = getColPathFromDocPath(op.path);
    const id = getIdFromDocPath(op.path);

    if (op.type === 'delete') {
      await idbPutDoc({ path: op.path, colPath, id, data: null, updatedAt: nowMs });
    } else {
      const existing = await idbGetDoc(op.path);
      const resolved = resolveLocalSentinels(op.data || {}, nowMs) as DocumentData;
      let nextData: DocumentData;
      if (op.type === 'update') {
        nextData = deepClone(existing?.data || {});
        for (const [k, v] of Object.entries(resolved)) {
          if (v !== undefined) setNestedField(nextData, k, deepClone(v));
        }
      } else if (op.type === 'merge') {
        nextData = { ...(existing?.data ? deepClone(existing.data) : {}), ...resolved };
      } else {
        nextData = resolved;
      }
      await idbPutDoc({
        path: op.path,
        colPath,
        id,
        data: nextData,
        createdAt: existing?.createdAt ?? nowMs,
        updatedAt: nowMs,
      });
    }
  }

  // 2. Persist in FIFO outbox and mark pending so hasPendingWrites === true right away
  addPendingPaths(ops);
  const seq = await idbAddOutbox({ ops, createdAt: nowMs });

  // 3. Immediately update active onSnapshot listeners with optimistic local state
  notifyListenersForPaths(touchedPaths, false);

  // 4. Return promise that settles once this outbox entry is acknowledged (or permanently rejected)
  const ackPromise = new Promise<void>((resolve, reject) => {
    outboxWaiters.set(seq, { resolve, reject });
  });

  // Trigger immediate flush attempt
  void flushOutbox();

  return ackPromise;
}

// ==================== ACTIVE onSnapshot REGISTRY ====================

const POLL_INTERVAL_MS = 30_000;

interface ActiveListener {
  kind: 'doc' | 'query';
  path: string; // doc path or colPath
  colKey: string; // collection path whose change counter this listener follows
  seenV?: number; // counter value its data is at least as new as
  emitFromCache: () => Promise<void>;
  refreshFromServer: () => Promise<boolean>; // true when fresh data came back
}

// Last change counter seen per collection path (from /api/db/versions).
const lastVersions = new Map<string, number>();

const activeListeners = new Set<ActiveListener>();
let pollTimer: ReturnType<typeof setInterval> | null = null;
let globalHooksInstalled = false;

let versionsInFlight = false;

// One small request asks which collections changed; only those listeners re-read.
// If the counters can't be read, every listener re-reads as before.
function refreshAllListeners(): void {
  if (networkDisabled || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
  if (versionsInFlight) return;
  versionsInFlight = true;
  void flushOutbox()
    .then(async () => {
      const list = [...activeListeners];
      if (!list.length) return;
      const keys = [...new Set(list.map((l) => l.colKey))];
      let versions: Record<string, number> | null = null;
      try {
        const res = await callWorkerApi<{ versions?: Record<string, number> }>('/api/db/versions', { keys });
        versions = res.versions || {};
      } catch {
        versions = null;
      }
      for (const l of list) {
        if (!versions) {
          void l.refreshFromServer();
          continue;
        }
        const v = Number(versions[l.colKey] || 0);
        lastVersions.set(l.colKey, v);
        if (l.seenV === v) continue;
        void l.refreshFromServer().then((ok) => {
          if (ok) l.seenV = v;
        });
      }
    })
    .finally(() => {
      versionsInFlight = false;
    });
}

function notifyListenersForPaths(paths: Set<string>, alsoRefreshFromServer: boolean): void {
  const cols = new Set<string>();
  for (const p of paths) cols.add(getColPathFromDocPath(p));

  for (const l of activeListeners) {
    const matches =
      (l.kind === 'doc' && paths.has(l.path)) ||
      (l.kind === 'query' && cols.has(l.path));
    if (!matches) continue;
    void l.emitFromCache();
    if (alsoRefreshFromServer && !networkDisabled && (typeof navigator === 'undefined' || navigator.onLine)) {
      void l.refreshFromServer();
    }
  }
}

export function notifyWriteRefresh(paths: string[]): void {
  notifyListenersForPaths(new Set(paths), true);
}

function ensureGlobalHooks(): void {
  if (globalHooksInstalled || typeof window === 'undefined') return;
  globalHooksInstalled = true;

  void hydrateOutboxPendingCounts();

  window.addEventListener('online', () => {
    refreshAllListeners();
  });
  window.addEventListener('focus', () => {
    refreshAllListeners();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshAllListeners();
    }
  });

  auth.onIdTokenChanged((user) => {
    if (user) {
      void flushOutbox();
    }
  });

  pollTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    refreshAllListeners();
  }, POLL_INTERVAL_MS);
}

// ==================== PUBLIC FIRESTORE-COMPATIBLE READ/WRITE API ====================

export async function getDocFromCache<T = DocumentData>(
  ref: DocumentReference<T>
): Promise<DocumentSnapshot<T>> {
  await hydrateOutboxPendingCounts();
  const cached = await idbGetDoc(ref.path);
  if (!cached) {
    throw new Error(`Failed to get document from cache: ${ref.path}`);
  }
  return makeDocSnapshot<T>(ref, cached.data, true);
}

export async function getDoc<T = DocumentData>(
  ref: DocumentReference<T>
): Promise<DocumentSnapshot<T>> {
  await hydrateOutboxPendingCounts();
  try {
    const res = await callWorkerApi<{
      exists: boolean;
      path: string;
      id: string;
      data?: DocumentData;
      createdAt?: number | null;
      updatedAt?: number | null;
    }>('/api/db/get', { path: ref.path });

    // Preserve local optimistic doc if there are still unsynced outbox writes for this exact path
    if (hasPendingForPath(ref.path)) {
      const cached = await idbGetDoc(ref.path);
      if (cached) return makeDocSnapshot<T>(ref, cached.data, true);
    }

    const data = res.exists && res.data ? res.data : null;
    await idbPutDoc({
      path: ref.path,
      colPath: getColPathFromDocPath(ref.path),
      id: ref.id,
      data,
      createdAt: res.createdAt ?? null,
      updatedAt: res.updatedAt ?? null,
    });
    return makeDocSnapshot<T>(ref, data, false);
  } catch (err) {
    if (isTransientError(err)) {
      const cached = await idbGetDoc(ref.path);
      if (cached) return makeDocSnapshot<T>(ref, cached.data, true);
    }
    throw err;
  }
}

export async function getDocsFromCache<T = DocumentData>(
  target: CollectionReference<T> | Query<T>
): Promise<QuerySnapshot<T>> {
  await hydrateOutboxPendingCounts();
  const spec = normalizeQuerySpec(target as CollectionReference<unknown> | Query<unknown>);
  const cachedQuery = await idbGetQuery(spec.key);
  const allColDocs = await idbGetDocsByCol(spec.colPath);

  if (!cachedQuery && allColDocs.length === 0) {
    return makeQuerySnapshot<T>(spec.colPath, [], true);
  }

  const aliveRows = allColDocs
    .filter((r) => r.data !== null)
    .map((r) => ({ path: r.path, id: r.id, data: r.data as DocumentData }));
  const filtered = filterAndSortRows(aliveRows, spec);
  return makeQuerySnapshot<T>(spec.colPath, filtered, true);
}

export async function getDocs<T = DocumentData>(
  target: CollectionReference<T> | Query<T>
): Promise<QuerySnapshot<T>> {
  await hydrateOutboxPendingCounts();
  const spec = normalizeQuerySpec(target as CollectionReference<unknown> | Query<unknown>);

  try {
    const res = await callWorkerApi<{
      docs: Array<{
        path: string;
        id: string;
        data: DocumentData;
        createdAt?: number | null;
        updatedAt?: number | null;
      }>;
    }>('/api/db/query', {
      path: spec.colPath,
      where: spec.wheres,
      orderBy: spec.orderBys,
      limit: spec.limitCount ?? undefined,
      startAfter: spec.startAfterPayload,
    });

    const serverMap = new Map<string, { path: string; id: string; data: DocumentData }>();
    const serverPaths: string[] = [];

    for (const d of res.docs || []) {
      serverPaths.push(d.path);
      if (hasPendingForPath(d.path)) {
        const local = await idbGetDoc(d.path);
        if (local && local.data !== null) {
          serverMap.set(d.path, { path: d.path, id: d.id, data: local.data });
        }
        continue;
      }
      serverMap.set(d.path, { path: d.path, id: d.id, data: d.data });
      await idbPutDoc({
        path: d.path,
        colPath: spec.colPath,
        id: d.id,
        data: d.data,
        createdAt: d.createdAt ?? null,
        updatedAt: d.updatedAt ?? null,
      });
    }

    // Reconcile deletions for unfiltered full-collection queries without pending writes
    const isUnfilteredFullCol =
      spec.wheres.length === 0 && spec.limitCount === null && !spec.startAfterPayload;
    if (isUnfilteredFullCol) {
      const existingCached = await idbGetDocsByCol(spec.colPath);
      const serverPathSet = new Set(serverPaths);
      for (const rec of existingCached) {
        if (!serverPathSet.has(rec.path) && !hasPendingForPath(rec.path) && rec.data !== null) {
          await idbPutDoc({ ...rec, data: null, updatedAt: Date.now() });
        }
      }
    }

    // Overlay any local pending-write docs in this collection that match the query
    if (hasPendingForCol(spec.colPath)) {
      const localDocs = await idbGetDocsByCol(spec.colPath);
      for (const rec of localDocs) {
        if (!hasPendingForPath(rec.path)) continue;
        if (rec.data === null) {
          serverMap.delete(rec.path);
        } else {
          serverMap.set(rec.path, { path: rec.path, id: rec.id, data: rec.data });
        }
      }
    }

    await idbPutQuery({
      key: spec.key,
      colPath: spec.colPath,
      docPaths: serverPaths,
      updatedAt: Date.now(),
    });

    const finalRows = hasPendingForCol(spec.colPath)
      ? filterAndSortRows(Array.from(serverMap.values()), spec)
      : Array.from(serverMap.values());

    return makeQuerySnapshot<T>(spec.colPath, finalRows, false);
  } catch (err) {
    if (isTransientError(err)) {
      const cachedQuery = await idbGetQuery(spec.key);
      const allColDocs = await idbGetDocsByCol(spec.colPath);
      if (cachedQuery || allColDocs.length > 0) {
        const aliveRows = allColDocs
          .filter((r) => r.data !== null)
          .map((r) => ({ path: r.path, id: r.id, data: r.data as DocumentData }));
        return makeQuerySnapshot<T>(spec.colPath, filterAndSortRows(aliveRows, spec), true);
      }
    }
    throw err;
  }
}

export function setDoc<T = DocumentData>(
  ref: DocumentReference<T>,
  data: DocumentData,
  options?: SetOptions
): Promise<void> {
  const clean = serializeValue(data) as DocumentData;
  return enqueueAndCommitOps([
    {
      type: options?.merge ? 'merge' : 'set',
      path: ref.path,
      data: clean,
    },
  ]);
}

export function updateDoc<T = DocumentData>(
  ref: DocumentReference<T>,
  data: DocumentData
): Promise<void> {
  const clean = serializeValue(data) as DocumentData;
  return enqueueAndCommitOps([
    {
      type: 'update',
      path: ref.path,
      data: clean,
    },
  ]);
}

export function deleteDoc<T = DocumentData>(ref: DocumentReference<T>): Promise<void> {
  return enqueueAndCommitOps([{ type: 'delete', path: ref.path }]);
}

export async function addDoc<T = DocumentData>(
  colRef: CollectionReference<T>,
  data: DocumentData
): Promise<DocumentReference<T>> {
  const newRef = doc<T>(colRef);
  await setDoc(newRef, data);
  return newRef;
}

export interface WriteBatch {
  set<T = DocumentData>(ref: DocumentReference<T>, data: DocumentData, options?: SetOptions): WriteBatch;
  update<T = DocumentData>(ref: DocumentReference<T>, data: DocumentData): WriteBatch;
  delete<T = DocumentData>(ref: DocumentReference<T>): WriteBatch;
  commit(): Promise<void>;
}

export function writeBatch(_db: DbInstance): WriteBatch {
  const ops: WireOp[] = [];
  const batch: WriteBatch = {
    set(ref, data, options) {
      ops.push({
        type: options?.merge ? 'merge' : 'set',
        path: ref.path,
        data: serializeValue(data) as DocumentData,
      });
      return batch;
    },
    update(ref, data) {
      ops.push({
        type: 'update',
        path: ref.path,
        data: serializeValue(data) as DocumentData,
      });
      return batch;
    },
    delete(ref) {
      ops.push({ type: 'delete', path: ref.path });
      return batch;
    },
    async commit() {
      if (ops.length === 0) return;
      await enqueueAndCommitOps(ops.slice());
    },
  };
  return batch;
}

// ==================== onSnapshot (CACHE-FIRST + 20s POLL + FOCUS + ONLINE + POST-WRITE) ====================

export function onSnapshot<T = DocumentData>(
  target: DocumentReference<T>,
  onNext: (snap: DocumentSnapshot<T>) => void,
  onError?: (err: Error) => void
): Unsubscribe;
export function onSnapshot<T = DocumentData>(
  target: DocumentReference<T>,
  options: SnapshotListenOptions,
  onNext: (snap: DocumentSnapshot<T>) => void,
  onError?: (err: Error) => void
): Unsubscribe;
export function onSnapshot<T = DocumentData>(
  target: CollectionReference<T> | Query<T>,
  onNext: (snap: QuerySnapshot<T>) => void,
  onError?: (err: Error) => void
): Unsubscribe;
export function onSnapshot<T = DocumentData>(
  target: CollectionReference<T> | Query<T>,
  options: SnapshotListenOptions,
  onNext: (snap: QuerySnapshot<T>) => void,
  onError?: (err: Error) => void
): Unsubscribe;
export function onSnapshot<T = DocumentData>(
  target: DocumentReference<T> | CollectionReference<T> | Query<T>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  arg2: SnapshotListenOptions | ((snap: any) => void),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  arg3?: ((snap: any) => void) | ((err: Error) => void),
  arg4?: (err: Error) => void
): Unsubscribe {
  ensureGlobalHooks();

  let options: SnapshotListenOptions = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let onNext: (snap: any) => void;
  let onError: ((err: Error) => void) | undefined;

  if (typeof arg2 === 'function') {
    onNext = arg2;
    onError = arg3 as ((err: Error) => void) | undefined;
  } else {
    options = arg2 || {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onNext = arg3 as (snap: any) => void;
    onError = arg4;
  }

  let unsubscribed = false;
  let lastSig = '';
  let inFlight = false;

  const emitDoc = (snap: DocumentSnapshot<T>) => {
    if (unsubscribed) return;
    const sig = JSON.stringify({
      exists: snap.exists(),
      data: snap.data() ?? null,
      meta: options.includeMetadataChanges ? snap.metadata.hasPendingWrites : null,
    });
    if (sig === lastSig) return;
    lastSig = sig;
    try {
      onNext(snap);
    } catch (err) {
      console.error('onSnapshot doc listener error:', err);
    }
  };

  const emitQuery = (snap: QuerySnapshot<T>) => {
    if (unsubscribed) return;
    const sig = JSON.stringify({
      docs: snap.docs.map((d) => ({
        id: d.id,
        data: d.data(),
        pending: options.includeMetadataChanges ? d.metadata.hasPendingWrites : null,
      })),
      pending: options.includeMetadataChanges ? snap.metadata.hasPendingWrites : null,
    });
    if (sig === lastSig) return;
    lastSig = sig;
    try {
      onNext(snap);
    } catch (err) {
      console.error('onSnapshot query listener error:', err);
    }
  };

  const listener: ActiveListener =
    target.type === 'document'
      ? {
          kind: 'doc',
          path: target.path,
          colKey: getColPathFromDocPath(target.path),
          emitFromCache: async () => {
            if (unsubscribed) return;
            await hydrateOutboxPendingCounts();
            const cached = await idbGetDoc(target.path);
            if (cached) {
              emitDoc(makeDocSnapshot<T>(target, cached.data, true));
            }
          },
          refreshFromServer: async () => {
            if (unsubscribed || inFlight) return false;
            inFlight = true;
            try {
              const snap = await getDoc<T>(target);
              emitDoc(snap);
              return true;
            } catch (err) {
              if (!unsubscribed && !isTransientError(err) && onError) {
                onError(err instanceof Error ? err : new Error(String(err)));
              }
              return false;
            } finally {
              inFlight = false;
            }
          },
        }
      : {
          kind: 'query',
          path: target.path,
          colKey: target.path,
          emitFromCache: async () => {
            if (unsubscribed) return;
            const snap = await getDocsFromCache<T>(target);
            if (snap.size > 0 || (await idbGetQuery(normalizeQuerySpec(target as CollectionReference<unknown> | Query<unknown>).key))) {
              emitQuery(snap);
            }
          },
          refreshFromServer: async () => {
            if (unsubscribed || inFlight) return false;
            inFlight = true;
            try {
              const snap = await getDocs<T>(target);
              emitQuery(snap);
              return true;
            } catch (err) {
              if (!unsubscribed && isTransientError(err) && lastSig === '') {
                const snap = await getDocsFromCache<T>(target);
                emitQuery(snap);
              } else if (!unsubscribed && !isTransientError(err) && onError) {
                onError(err instanceof Error ? err : new Error(String(err)));
              }
              return false;
            } finally {
              inFlight = false;
            }
          },
        };

  // Its first read below is at least as new as the last counter seen for this collection.
  if (lastVersions.has(listener.colKey)) listener.seenV = lastVersions.get(listener.colKey);
  activeListeners.add(listener);

  // 1. Emit cached snapshot immediately so offline screens open instantly
  void listener.emitFromCache().finally(() => {
    if (!unsubscribed) {
      // 2. Fetch fresh data from D1 immediately
      void listener.refreshFromServer();
    }
  });

  return () => {
    unsubscribed = true;
    activeListeners.delete(listener);
  };
}

// ==================== SYNC & NETWORK CONTROL ====================

export async function waitForPendingWrites(_db: DbInstance): Promise<void> {
  await flushOutbox();
  const remaining = await idbGetAllOutbox();
  if (remaining.length > 0) {
    throw new Error('pending_writes_remaining');
  }
}

export async function disableNetwork(_db: DbInstance): Promise<void> {
  networkDisabled = true;
}

export async function enableNetwork(_db: DbInstance): Promise<void> {
  networkDisabled = false;
  refreshAllListeners();
}

export function getPendingOutboxCount(): number {
  let total = 0;
  for (const c of pendingPathCounts.values()) total += c;
  return total;
}

// Keep pollTimer referenced cleanly
void pollTimer;
