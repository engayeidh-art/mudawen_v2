// Saves reports that a phone still holds in the old app's offline storage (the Firestore cache
// on this device) and never reached the server. It only reads that storage, with the network
// off for it, and sends a copy to Cloudflare (/api/rescue). The admin then moves the copies in.
import { useEffect, useState } from 'react';
import { getApp } from 'firebase/app';
import { onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import {
  collection,
  disableNetwork,
  doc,
  getDocFromCache,
  getDocsFromCache,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { auth, googleProvider } from '../lib/firebase';
import { toPlain } from '../importTool/transform';

const DB_IDS = ['ai-studio-0c0dae57-1534-45e8-a81d-824e4b201f87', '(default)'];
const WS_SUBS = ['clients', 'phrasebook'];
const box = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';

interface Found {
  path: string;
  title: string;
  defects: number;
  onServer: boolean | null;
}

async function api(path: string, body: unknown) {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { ok: res.ok, status: res.status, json };
}

async function cachedDocs(db: Firestore, segs: string[]) {
  try {
    const snap = await getDocsFromCache(collection(db, segs[0], ...segs.slice(1)));
    return snap.docs;
  } catch {
    return [];
  }
}

export default function RescueApp() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [saved, setSaved] = useState<number | null>(null);

  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);
        setReady(true);
      }),
    []
  );

  async function signIn() {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (e) {
      setMsg('تعذّر تسجيل الدخول: ' + String((e as { code?: string })?.code || e));
    }
  }

  async function run() {
    if (!user) return;
    setRunning(true);
    setMsg('أقرأ التقارير المحفوظة في الجوال…');
    setFound(null);
    setSaved(null);
    try {
      const out: Array<{ path: string; data: unknown }> = [];
      const reports: Found[] = [];
      const me = await api('/api/db/get', { path: 'users/' + user.uid });
      const wsIds = new Set<string>();
      const d1Ws = (me.json?.data as { activeWorkspaceId?: string } | undefined)?.activeWorkspaceId;
      if (d1Ws) wsIds.add(d1Ws);

      for (const id of DB_IDS) {
        let db: Firestore;
        try {
          db = initializeFirestore(
            getApp(),
            { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
            id
          );
          await disableNetwork(db); // read this device's copy only, send nothing to Google
        } catch (e) {
          console.warn('cache open failed', id, e);
          continue;
        }
        try {
          const u = await getDocFromCache(doc(db, 'users', user.uid));
          const ws = u.data()?.activeWorkspaceId;
          if (typeof ws === 'string' && ws) wsIds.add(ws);
          if (u.exists()) out.push({ path: 'users/' + user.uid, data: toPlain(u.data()) });
        } catch {
          /* not cached */
        }
        for (const w of await cachedDocs(db, ['workspaces'])) {
          const ids = w.data()?.memberIds;
          if (w.data()?.ownerId === user.uid || (Array.isArray(ids) && ids.includes(user.uid))) wsIds.add(w.id);
        }
        for (const d of await cachedDocs(db, ['users', user.uid, 'clientProjects'])) {
          out.push({ path: `users/${user.uid}/clientProjects/${d.id}`, data: toPlain(d.data()) });
        }
        for (const ws of wsIds) {
          for (const sub of WS_SUBS) {
            for (const d of await cachedDocs(db, ['workspaces', ws, sub])) {
              out.push({ path: `workspaces/${ws}/${sub}/${d.id}`, data: toPlain(d.data()) });
            }
          }
          for (const r of await cachedDocs(db, ['workspaces', ws, 'reports'])) {
            const path = `workspaces/${ws}/reports/${r.id}`;
            if (reports.some((x) => x.path === path)) continue;
            out.push({ path, data: toPlain(r.data()) });
            const defects = await cachedDocs(db, ['workspaces', ws, 'reports', r.id, 'defects']);
            for (const d of defects) out.push({ path: `${path}/defects/${d.id}`, data: toPlain(d.data()) });
            reports.push({ path, title: String(r.data().title || r.id), defects: defects.length, onServer: null });
          }
        }
      }

      for (const r of reports) {
        const res = await api('/api/db/get', { path: r.path });
        r.onServer = res.ok ? Boolean(res.json?.exists) : res.status === 403 ? false : null;
      }
      setFound([...reports]);

      if (!out.length) {
        setMsg('ما لقيت تقارير محفوظة في هذا الجوال.');
        return;
      }
      setMsg('أرسل نسخة لـ Cloudflare…');
      let n = 0;
      for (let i = 0; i < out.length; i += 100) {
        const res = await api('/api/rescue', { docs: out.slice(i, i + 100) });
        if (!res.ok) throw new Error(String(res.json?.error || res.status));
        n += Number(res.json?.saved || 0);
      }
      setSaved(n);
      setMsg('انحفظت النسخة. أبلغ المدير يكمّل.');
    } catch (e) {
      setMsg('توقف: ' + String((e as Error)?.message || e).slice(0, 160));
    } finally {
      setRunning(false);
    }
  }

  const missing = found?.filter((r) => r.onServer === false) || [];

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 p-4 font-sans text-slate-800">
      <div className="mx-auto max-w-xl space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold">استرجاع التقارير من الجوال</h1>
          <button className="text-sm text-slate-500 underline" onClick={() => window.location.assign('/')}>
            رجوع للتطبيق
          </button>
        </div>
        <p className="text-sm text-slate-600">
          تقرأ التقارير اللي بقت محفوظة في هذا الجوال من النسخة القديمة، وترسل نسخة منها. ما تحذف شي من الجوال.
        </p>
        <div className={box}>
          {!ready ? (
            <p>جاري التحميل…</p>
          ) : user ? (
            <p className="text-sm">
              داخل باسم <b dir="ltr">{user.email}</b>
            </p>
          ) : (
            <button className="w-full rounded-xl bg-emerald-700 px-4 py-3 font-semibold text-white" onClick={signIn}>
              دخول بحساب قوقل
            </button>
          )}
        </div>
        {user && (
          <div className={box}>
            <button
              disabled={running}
              className="w-full rounded-xl bg-emerald-700 px-4 py-3 font-semibold text-white disabled:opacity-50"
              onClick={run}
            >
              {running ? 'جاري…' : 'استرجع التقارير'}
            </button>
            {msg && <p className="mt-3 text-sm font-semibold">{msg}</p>}
            {found && (
              <div className="mt-3 space-y-1 text-sm">
                <p>تقارير لقيتها في الجوال: {found.length}</p>
                <p>منها ما وصلت للنظام: {missing.length}</p>
                <ul className="list-disc pr-5">
                  {missing.map((r) => (
                    <li key={r.path}>
                      {r.title} ({r.defects} ملاحظة)
                    </li>
                  ))}
                </ul>
                {saved !== null && <p className="text-emerald-700">انحفظ: {saved}</p>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
