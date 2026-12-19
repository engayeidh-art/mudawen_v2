import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { runFirestoreImport, type ImportProgress } from './runImport';

const box = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';

export default function ImportApp() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState('');
  const [p, setP] = useState<ImportProgress | null>(null);
  const stopRef = useRef(false);

  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);
        setReady(true);
      }),
    []
  );

  useEffect(() => {
    if (!p?.running) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [p?.running]);

  async function signIn() {
    setErr('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (e) {
      setErr('تعذّر تسجيل الدخول: ' + String((e as { code?: string })?.code || e));
    }
  }

  async function start() {
    stopRef.current = false;
    await runFirestoreImport(setP, () => stopRef.current);
  }

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 p-4 font-sans text-slate-800">
      <div className="mx-auto max-w-xl space-y-4">
        <h1 className="text-xl font-bold">نقل بيانات مدوّن من جوجل إلى Cloudflare</h1>
        <p className="text-sm text-slate-600">
          تنسخ البيانات والصور من قاعدتي جوجل (القديمة والحالية) مرة وحدة. ما تحذف ولا تغيّر شي في جوجل، وتقدر تشغّلها مرة
          ثانية بأمان. خل الصفحة مفتوحة لين تخلص.
        </p>

        <div className={box}>
          {!ready ? (
            <p>جاري التحميل…</p>
          ) : user ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm">
                داخل باسم <b dir="ltr">{user.email}</b>
              </span>
              {!p?.running && (
                <button className="text-sm text-slate-500 underline" onClick={() => signOut(auth)}>
                  خروج
                </button>
              )}
            </div>
          ) : (
            <button className="w-full rounded-xl bg-emerald-700 px-4 py-3 font-semibold text-white" onClick={signIn}>
              دخول بحساب قوقل (المدير)
            </button>
          )}
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        </div>

        {user && (
          <div className={box}>
            {!p?.running ? (
              <button className="w-full rounded-xl bg-emerald-700 px-4 py-3 font-semibold text-white" onClick={start}>
                {p ? 'شغّل النقل مرة ثانية' : 'ابدأ النقل'}
              </button>
            ) : (
              <button
                className="w-full rounded-xl border border-slate-300 px-4 py-3 font-semibold"
                onClick={() => (stopRef.current = true)}
              >
                أوقف
              </button>
            )}

            {p && (
              <div className="mt-4 space-y-2 text-sm">
                <p className="font-semibold">{p.phase}</p>
                <ul className="space-y-1">
                  <li>مستندات انقرأت من جوجل: {p.docsRead}</li>
                  <li>انحفظت في Cloudflare: {p.imported}</li>
                  <li>صور انتقلت: {p.photosMoved} (موجودة من قبل: {p.photosAlreadyThere})</li>
                  {p.photosFailed > 0 && <li>صور ما انتقلت وانحفظت مع البيانات بدالها: {p.photosFailed}</li>}
                </ul>
                {p.merged.length > 0 && (
                  <div className="rounded-xl bg-amber-50 p-3">
                    <p className="font-semibold">حسابات لها مساحتين، دمجت تقاريرها القديمة في الجديدة:</p>
                    <ul className="mt-1 list-disc pr-5">
                      {p.merged.map((m) => (
                        <li key={m.uid}>
                          {m.name}
                          {m.oldCredits ? ` (رصيدها القديم ${m.oldCredits} تقرير، ما انضاف تلقائياً)` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {p.skipped.length > 0 && (
                  <p className="text-slate-500">ما قدرت أقرأ: {p.skipped.join('، ')}</p>
                )}
                {p.done && <p className="font-semibold text-emerald-700">خلص النقل. افتح التطبيق من نفس الرابط وتأكد من تقاريرك.</p>}
                {p.stoppedReason && <p className="font-semibold text-red-600">{p.stoppedReason}</p>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
