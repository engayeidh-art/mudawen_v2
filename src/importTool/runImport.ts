// One-time copy of مدوّن data from Google Firestore (both databases of mudawen-f8185) into
// Cloudflare D1 (/api/admin/import) and photos into R2. Run once by the platform admin from
// /import.html. Safe to run again: the server keeps the newer copy of each document and a
// photo already in R2 with the same size is skipped. Nothing is written to or deleted from Firestore.

import { getApp } from 'firebase/app';
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  startAfter,
  type DocumentData,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase/firestore/lite';
import { auth } from '../lib/firebase';
import { cloudMediaSize, uploadMediaToCloud } from '../lib/mediaStore';
import { approxBytes, Remap, rowTimes, toPlain, type Plain } from './transform';

const SOURCES = [
  // Older database first, so the current one wins when a doc has no time of its own.
  { id: '(default)', label: 'القاعدة القديمة (قبل ١٦ ديسمبر)', fallbackMs: Date.UTC(2026, 11, 15) },
  { id: 'ai-studio-0c0dae57-1534-45e8-a81d-824e4b201f87', label: 'القاعدة الحالية', fallbackMs: Date.UTC(2026, 11, 16) },
];
const TOP_PLAIN = ['admins', 'profileChangeRequests', 'publicVerifications', 'plans', 'offers', 'paymentRequests'];
const SETTINGS = ['adminGate', 'billing', 'notes_library'];
const WS_SUBS = ['members', 'clients', 'phrasebook', 'creditLedger'];
const PAGE = 200;
const BATCH_DOCS = 40;
const BATCH_BYTES = 600_000;
const PHOTO_CONCURRENCY = 4;

export interface MergedAccount {
  uid: string;
  name: string;
  oldWorkspace: string;
  newWorkspace: string;
  oldCredits: number | null;
}

export interface ImportProgress {
  running: boolean;
  phase: string;
  docsRead: number;
  imported: number;
  photosMoved: number;
  photosAlreadyThere: number;
  photosFailed: number;
  skipped: string[];
  merged: MergedAccount[];
  done: boolean;
  stoppedReason?: string;
}

class Stop extends Error {}

function fsCode(err: unknown): string {
  return String((err as { code?: string })?.code || '');
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)?.[1] || 'image/webp';
  const bin = atob(base64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function runFirestoreImport(
  onProgress: (p: ImportProgress) => void,
  shouldStop: () => boolean
): Promise<ImportProgress> {
  const p: ImportProgress = {
    running: true,
    phase: 'بدء',
    docsRead: 0,
    imported: 0,
    photosMoved: 0,
    photosAlreadyThere: 0,
    photosFailed: 0,
    skipped: [],
    merged: [],
    done: false,
  };
  const emit = () => onProgress({ ...p, skipped: [...p.skipped], merged: [...p.merged] });
  const app = getApp();
  const remap = new Remap();

  // ---- sending to D1 ----
  let queue: Array<{ path: string; data: Plain; updatedAt: number; createdAt: number }> = [];
  let queueBytes = 0;

  async function post(docs: typeof queue) {
    for (let attempt = 0; ; attempt++) {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Stop('سجّل دخولك بحساب المدير أول.');
      let res: Response | null = null;
      try {
        res = await fetch('/api/admin/import', {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ docs }),
        });
      } catch {
        res = null;
      }
      if (res && res.ok) {
        p.imported += docs.length;
        emit();
        return;
      }
      if (res && (res.status === 401 || res.status === 403)) {
        throw new Stop('هذا الحساب ما عنده صلاحية المدير. سجّل بحساب eng.ayeidh.');
      }
      if (attempt >= 2) {
        throw new Stop('تعذّر الحفظ في Cloudflare' + (res ? ` (رمز ${res.status})` : ' (الإنترنت)') + '. شغّل الأداة مرة ثانية وتكمّل.');
      }
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }

  async function flush() {
    if (!queue.length) return;
    const docs = queue;
    queue = [];
    queueBytes = 0;
    await post(docs);
  }

  async function add(path: string, raw: DocumentData, fallbackMs: number, forceNewest = false) {
    const plain = remap.value((toPlain(raw) || {}) as Plain) as { [k: string]: Plain };
    const t = rowTimes(plain, fallbackMs);
    const updatedAt = forceNewest ? Date.now() : t.updatedAt;
    const createdAt = t.createdAt;
    const size = approxBytes(plain);
    if (queue.length && (queue.length >= BATCH_DOCS || queueBytes + size > BATCH_BYTES)) await flush();
    queue.push({ path: remap.path(path), data: plain, updatedAt, createdAt });
    queueBytes += size;
  }

  async function d1Get(path: string): Promise<Record<string, unknown> | null> {
    const token = await auth.currentUser?.getIdToken();
    if (!token) return null;
    try {
      const res = await fetch('/api/db/get', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ path }),
      });
      const body = (await res.json().catch(() => null)) as { exists?: boolean; data?: Record<string, unknown> } | null;
      return body?.exists && body.data ? body.data : null;
    } catch {
      return null;
    }
  }

  // ---- reading Firestore ----
  async function readPage(db: Firestore, segs: string[], after: QueryDocumentSnapshot<DocumentData> | null) {
    if (shouldStop()) throw new Stop('أوقفت النقل. تقدر تشغّله مرة ثانية ويكمّل.');
    const base = collection(db, segs[0], ...segs.slice(1));
    const q = after
      ? query(base, orderBy(documentId()), startAfter(after), limit(PAGE))
      : query(base, orderBy(documentId()), limit(PAGE));
    try {
      const snap = await getDocs(q);
      p.docsRead += Math.max(1, snap.size);
      return snap.docs;
    } catch (err) {
      const code = fsCode(err);
      if (code === 'resource-exhausted') throw new Stop('وصلت قاعدة جوجل لحدها اليومي. شغّل الأداة بكرة ويكمّل من نفسه.');
      if (code === 'permission-denied') {
        p.skipped.push(segs.join('/'));
        emit();
        return [];
      }
      throw err;
    }
  }

  async function forEachDoc(
    db: Firestore,
    segs: string[],
    fn: (d: QueryDocumentSnapshot<DocumentData>) => Promise<void>
  ) {
    let after: QueryDocumentSnapshot<DocumentData> | null = null;
    for (;;) {
      const docs = await readPage(db, segs, after);
      for (const d of docs) await fn(d);
      if (docs.length < PAGE) return;
      after = docs[docs.length - 1];
    }
  }

  async function readAll(db: Firestore, segs: string[]) {
    const out: QueryDocumentSnapshot<DocumentData>[] = [];
    await forEachDoc(db, segs, async (d) => {
      out.push(d);
    });
    return out;
  }

  // ---- photos ----
  async function movePhotos(db: Firestore, segs: string[], target: { ws: string; rep: string } | null, fallbackMs: number) {
    const docs = await readAll(db, segs);
    for (let i = 0; i < docs.length; i += PHOTO_CONCURRENCY) {
      await Promise.all(
        docs.slice(i, i + PHOTO_CONCURRENCY).map(async (d) => {
          const data = d.data() as { dataUrl?: string; fileName?: string };
          const path = segs.join('/') + '/' + d.id;
          if (!target || !data.dataUrl || !data.dataUrl.startsWith('data:')) {
            await add(path, d.data(), fallbackMs);
            return;
          }
          try {
            const blob = dataUrlToBlob(data.dataUrl);
            const ws = remap.map.get(target.ws) ?? target.ws;
            const existing = await cloudMediaSize(ws, target.rep, d.id);
            if (existing === blob.size) {
              p.photosAlreadyThere++;
            } else {
              const out = await uploadMediaToCloud(ws, target.rep, d.id, blob, data.fileName || d.id);
              if (out !== 'ok') throw new Error('upload_unsupported');
              p.photosMoved++;
            }
          } catch (err) {
            console.warn('photo copy failed, keeping it in D1', path, err);
            p.photosFailed++;
            await add(path, d.data(), fallbackMs); // still kept (inside D1) so nothing is lost
          }
          emit();
        })
      );
    }
  }

  try {
    if (!auth.currentUser) throw new Stop('سجّل دخولك بحساب المدير أول.');
    const dbs = SOURCES.map((s) => ({ ...s, db: getFirestore(app, s.id) }));

    // 1) Accounts that have a different workspace in each database: the old workspace's
    //    content goes into the workspace the app shows them now (same as the earlier merge plan).
    p.phase = 'قراءة الحسابات';
    emit();
    const usersBy = await Promise.all(dbs.map((s) => readAll(s.db, ['users'])));
    const newUsers = new Map(usersBy[1].map((d) => [d.id, d.data()]));
    for (const u of usersBy[0]) {
      const nu = newUsers.get(u.id);
      const from = u.data().activeWorkspaceId as string | undefined;
      const to = nu?.activeWorkspaceId as string | undefined;
      if (!nu || !from || !to || from === to) continue;
      const wsSnap = await getDoc(doc(dbs[0].db, 'workspaces', from));
      p.docsRead++;
      const members = (wsSnap.data()?.memberIds as string[] | undefined) || [];
      if (!wsSnap.exists() || members.length !== 1 || members[0] !== u.id) continue;
      remap.map.set(from, to);
      const credits = wsSnap.data()?.reportCredits;
      p.merged.push({
        uid: u.id,
        name: String(nu.displayName || nu.name || nu.email || u.data().email || u.id),
        oldWorkspace: from,
        newWorkspace: to,
        oldCredits: typeof credits === 'number' ? credits : null,
      });
    }
    // 2) The admin already works in a workspace on Cloudflare (made on the test link, holds a
    //    report issued there). Keep that one as his workspace and bring his Google ones into it.
    const me = auth.currentUser.uid;
    const d1Me = await d1Get('users/' + me);
    const d1Ws = typeof d1Me?.activeWorkspaceId === 'string' ? (d1Me.activeWorkspaceId as string) : '';
    if (d1Ws) {
      for (let si = 0; si < dbs.length; si++) {
        const fsMe = usersBy[si].find((u) => u.id === me)?.data();
        const fsWs = fsMe?.activeWorkspaceId as string | undefined;
        if (!fsWs || fsWs === d1Ws || remap.map.has(fsWs)) continue;
        const wsSnap = await getDoc(doc(dbs[si].db, 'workspaces', fsWs));
        p.docsRead++;
        const members = (wsSnap.data()?.memberIds as string[] | undefined) || [];
        if (wsSnap.exists() && members.length === 1 && members[0] === me) remap.map.set(fsWs, d1Ws);
      }
      // Old -> current -> Cloudflare: point every merged workspace straight at the final one.
      for (const [from, to] of remap.map) if (remap.map.has(to)) remap.map.set(from, remap.map.get(to)!);
      for (const m of p.merged) m.newWorkspace = remap.map.get(m.oldWorkspace) ?? m.newWorkspace;
    }
    emit();

    for (let si = 0; si < dbs.length; si++) {
      const s = dbs[si];
      const fb = s.fallbackMs;
      const tag = s.label;

      p.phase = `${tag}: الحسابات والإعدادات`;
      emit();
      // The admin's profile on the test link was typed in fresh; his live profile (current
      // database) is the right one, so it replaces it. His workspace stays the Cloudflare one.
      const isCurrent = si === dbs.length - 1;
      for (const u of usersBy[si]) await add('users/' + u.id, u.data(), fb, isCurrent && u.id === auth.currentUser.uid);
      for (const name of TOP_PLAIN) {
        await forEachDoc(s.db, [name], (d) => add(`${name}/${d.id}`, d.data(), fb));
      }
      for (const id of SETTINGS) {
        try {
          const snap = await getDoc(doc(s.db, 'platformSettings', id));
          p.docsRead++;
          if (snap.exists()) await add('platformSettings/' + id, snap.data(), fb);
        } catch (err) {
          if (fsCode(err) === 'resource-exhausted') throw new Stop('وصلت قاعدة جوجل لحدها اليومي. شغّل الأداة بكرة ويكمّل من نفسه.');
        }
      }
      // His own client list (others' are private to them).
      await forEachDoc(s.db, ['users', auth.currentUser.uid, 'clientProjects'], (d) =>
        add(`users/${auth.currentUser!.uid}/clientProjects/${d.id}`, d.data(), fb)
      );

      p.phase = `${tag}: مساحات العمل والتقارير`;
      emit();
      const workspaces = await readAll(s.db, ['workspaces']);
      for (const ws of workspaces) {
        // A merged account's old workspace: only its content is copied (into the new one).
        const merged = remap.map.has(ws.id);
        if (!merged) await add('workspaces/' + ws.id, ws.data(), fb);
        for (const sub of WS_SUBS) {
          if (merged && (sub === 'members' || sub === 'creditLedger')) continue;
          await forEachDoc(s.db, ['workspaces', ws.id, sub], (d) => add(`workspaces/${ws.id}/${sub}/${d.id}`, d.data(), fb));
        }
        const reports = await readAll(s.db, ['workspaces', ws.id, 'reports']);
        for (const r of reports) {
          p.phase = `${tag}: تقرير ${String(r.data().title || r.id).slice(0, 40)}`;
          emit();
          await add(`workspaces/${ws.id}/reports/${r.id}`, r.data(), fb);
          await forEachDoc(s.db, ['workspaces', ws.id, 'reports', r.id, 'defects'], (d) =>
            add(`workspaces/${ws.id}/reports/${r.id}/defects/${d.id}`, d.data(), fb)
          );
          await movePhotos(s.db, ['workspaces', ws.id, 'reports', r.id, 'media'], { ws: ws.id, rep: r.id }, fb);
        }
      }

      p.phase = `${tag}: روابط العملاء`;
      emit();
      const pubs = await readAll(s.db, ['publicReports']);
      for (const pr of pubs) {
        const data = pr.data();
        await add('publicReports/' + pr.id, data, fb);
        await forEachDoc(s.db, ['publicReports', pr.id, 'defects'], (d) => add(`publicReports/${pr.id}/defects/${d.id}`, d.data(), fb));
        const target =
          typeof data.workspaceId === 'string' && typeof data.reportId === 'string'
            ? { ws: data.workspaceId, rep: data.reportId }
            : null;
        await movePhotos(s.db, ['publicReports', pr.id, 'media'], target, fb);
      }
      await flush();
    }

    p.phase = 'خلص النقل';
    p.done = true;
  } catch (err) {
    try {
      await flush();
    } catch {
      /* keep the first reason */
    }
    p.stoppedReason = err instanceof Stop ? err.message : `توقف بسبب خطأ: ${String((err as Error)?.message || err).slice(0, 200)}`;
    console.error('import stopped', err);
  }
  p.running = false;
  emit();
  return p;
}

