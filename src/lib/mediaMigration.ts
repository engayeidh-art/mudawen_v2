// One-time move of photos and voice clips from Firestore media docs to R2.
//
// Run by the platform admin from the admin console on mudawen.app (the R2 endpoint lets the
// admin upload to any workspace). Each media doc is read once, uploaded to R2 under the same
// key the app uses (ws/<ws>/rep/<rep>/<id>), checked by size, and only then deleted from
// Firestore, so a second run only reads what is still left. The app already looks in R2 first
// and Firestore second, so photos keep showing during the move.

import {
  collection,
  deleteDoc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  QueryDocumentSnapshot,
  DocumentData,
} from 'firebase/firestore';
import { db } from './firebase';
import { dataUrlToBlob } from './photoVault';
import { CloudMediaError, cloudMediaSize, uploadMediaToCloud } from './mediaStore';

const PAGE_SIZE = 10;
const CONCURRENCY = 3;
const STOP_AFTER_FAILURES_IN_A_ROW = 5;

export interface MediaMoveProgress {
  phase: 'idle' | 'workspaces' | 'reports' | 'public' | 'done' | 'stopped';
  reportsTotal: number;
  reportsDone: number;
  moved: number;
  alreadyThere: number;
  failed: number;
  firestoreReads: number;
  message?: string;
}

export interface MediaMoveOptions {
  deleteFromFirestore: boolean;
  onProgress: (p: MediaMoveProgress) => void;
  shouldStop: () => boolean;
}

class StopMove extends Error {}

function isQuotaError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || '';
  return code === 'resource-exhausted' || /quota/i.test(String((err as Error)?.message || ''));
}

export async function moveFirestoreMediaToR2(opts: MediaMoveOptions): Promise<MediaMoveProgress> {
  const p: MediaMoveProgress = {
    phase: 'workspaces',
    reportsTotal: 0,
    reportsDone: 0,
    moved: 0,
    alreadyThere: 0,
    failed: 0,
    firestoreReads: 0,
  };
  const emit = () => opts.onProgress({ ...p });
  let failuresInARow = 0;

  async function moveOne(snap: QueryDocumentSnapshot<DocumentData>, workspaceId: string, reportId: string) {
    const data = snap.data() as { dataUrl?: string; fileName?: string };
    if (!data.dataUrl || !data.dataUrl.startsWith('data:')) return;
    try {
      const blob = dataUrlToBlob(data.dataUrl);
      let size = await cloudMediaSize(workspaceId, reportId, snap.id);
      if (size === blob.size) {
        p.alreadyThere++;
      } else {
        const out = await uploadMediaToCloud(workspaceId, reportId, snap.id, blob, data.fileName || `${snap.id}`);
        if (out !== 'ok') throw new StopMove('افتح الأداة من mudawen.app، هذا الرابط ما فيه تخزين الصور.');
        size = await cloudMediaSize(workspaceId, reportId, snap.id);
        if (size !== blob.size) throw new Error('size mismatch after upload');
        p.moved++;
      }
      if (opts.deleteFromFirestore) await deleteDoc(snap.ref);
      failuresInARow = 0;
    } catch (err) {
      if (err instanceof StopMove) throw err;
      if (isQuotaError(err)) throw new StopMove('وصلت قاعدة البيانات لحدها اليومي. كمّل بعد ما يتجدد الحد.');
      if (err instanceof CloudMediaError && (err.status === 401 || err.status === 403)) {
        throw new StopMove('حساب المدير ما قدر يرفع الصور. سجّل خروج ودخول وجرّب مرة ثانية.');
      }
      p.failed++;
      failuresInARow++;
      console.warn('media move failed for', snap.ref.path, err);
      if (failuresInARow >= STOP_AFTER_FAILURES_IN_A_ROW) {
        throw new StopMove('فشل نقل عدة صور ورا بعض. تأكد من الإنترنت وكمّل بعدين.');
      }
    }
    emit();
  }

  async function moveCollection(
    path: string[],
    target: (snap: QueryDocumentSnapshot<DocumentData>) => { workspaceId: string; reportId: string } | null
  ) {
    let last: QueryDocumentSnapshot<DocumentData> | null = null;
    for (;;) {
      if (opts.shouldStop()) throw new StopMove('أوقفت النقل. تقدر تكمّل من نفس المكان.');
      const base = collection(db, path[0], ...path.slice(1));
      const q = last
        ? query(base, orderBy(documentId()), startAfter(last), limit(PAGE_SIZE))
        : query(base, orderBy(documentId()), limit(PAGE_SIZE));
      const page = await getDocs(q);
      p.firestoreReads += Math.max(1, page.size);
      if (page.empty) return;
      const docs = page.docs;
      for (let i = 0; i < docs.length; i += CONCURRENCY) {
        await Promise.all(
          docs.slice(i, i + CONCURRENCY).map((d) => {
            const t = target(d);
            return t ? moveOne(d, t.workspaceId, t.reportId) : Promise.resolve();
          })
        );
      }
      if (docs.length < PAGE_SIZE) return;
      last = docs[docs.length - 1];
    }
  }

  try {
    emit();
    const wsSnap = await getDocs(collection(db, 'workspaces'));
    p.firestoreReads += Math.max(1, wsSnap.size);
    const reports: Array<{ ws: string; rep: string }> = [];
    for (const ws of wsSnap.docs) {
      if (opts.shouldStop()) throw new StopMove('أوقفت النقل. تقدر تكمّل من نفس المكان.');
      const repSnap = await getDocs(collection(db, 'workspaces', ws.id, 'reports'));
      p.firestoreReads += Math.max(1, repSnap.size);
      for (const r of repSnap.docs) reports.push({ ws: ws.id, rep: r.id });
    }
    p.phase = 'reports';
    p.reportsTotal = reports.length;
    emit();
    for (const r of reports) {
      await moveCollection(['workspaces', r.ws, 'reports', r.rep, 'media'], () => ({
        workspaceId: r.ws,
        reportId: r.rep,
      }));
      p.reportsDone++;
      emit();
    }

    // Copies made for the client report link (publicReports/<code>/media).
    p.phase = 'public';
    emit();
    const pubSnap = await getDocs(collection(db, 'publicReports'));
    p.firestoreReads += Math.max(1, pubSnap.size);
    for (const pub of pubSnap.docs) {
      const pd = pub.data() as { workspaceId?: string; reportId?: string };
      await moveCollection(['publicReports', pub.id, 'media'], (snap) => {
        const md = snap.data() as { workspaceId?: string; reportId?: string };
        const workspaceId = md.workspaceId || pd.workspaceId;
        const reportId = md.reportId || pd.reportId;
        return workspaceId && reportId ? { workspaceId, reportId } : null;
      });
    }
    p.phase = 'done';
    p.message = p.failed
      ? `انتهى النقل، وفيه ${p.failed} ما انتقلت. شغّل الأداة مرة ثانية تكمّلها.`
      : 'انتهى النقل.';
  } catch (err) {
    p.phase = 'stopped';
    if (err instanceof StopMove) p.message = err.message;
    else if (isQuotaError(err)) p.message = 'وصلت قاعدة البيانات لحدها اليومي. كمّل بعد ما يتجدد الحد.';
    else p.message = 'توقف النقل بسبب خطأ. جرّب مرة ثانية.';
    console.warn('media move stopped:', err);
  }
  emit();
  return p;
}
