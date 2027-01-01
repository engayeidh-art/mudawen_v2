// The page where an engineer allows (or refuses) an AI assistant into his account. Opened by Claude, ChatGPT…
// at /api/oauth/authorize; the answer goes back to them through /api/ai/decide.
import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Check, Eye, Pencil, ShieldAlert, X } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { callWorkerApi } from '../lib/db';
import { aiErrorText } from '../lib/aiConnect';

const KEYS = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'resource'];
const MAIN = 'w-full h-12 rounded-xl bg-[#0F5C4D] text-white text-sm font-semibold hover:bg-[#0B463B] disabled:opacity-50';
const PLAIN = 'w-full h-12 rounded-xl border border-[#CBD5E1] bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F8F9FA] disabled:opacity-50';

interface Asking {
  name: string;
  host: string;
  local: boolean;
}

export default function ConnectApp() {
  const params = useMemo(() => {
    const q = new URLSearchParams(window.location.search);
    return Object.fromEntries(KEYS.filter((k) => q.has(k)).map((k) => [k, q.get(k)!]));
  }, []);
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [write, setWrite] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');

  useEffect(() => onAuthStateChanged(auth, setUser), []);
  useEffect(() => {
    callWorkerApi<Asking & { redirect?: string }>('/api/ai/request', { params })
      .then((r) => (r.redirect ? window.location.replace(r.redirect) : setAsking(r)))
      .catch((e) => setError(aiErrorText(e)));
  }, [params]);

  const signIn = async () => {
    setError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch {
      setError('تعذر تسجيل الدخول بحساب Google. تأكد من السماح بالنوافذ المنبثقة وحاول مجدداً.');
    }
  };

  const decide = async (allow: boolean) => {
    setBusy(true);
    setError('');
    try {
      const r = await callWorkerApi<{ redirect: string }>('/api/ai/decide', { params, allow, write });
      setDone(allow ? 'تم السماح. يمكنك العودة إلى البرنامج.' : 'لم يُسمح بالربط. يمكنك إغلاق هذه الصفحة.');
      window.location.replace(r.redirect);
    } catch (e) {
      setError(aiErrorText(e));
      setBusy(false);
    }
  };

  const choices = [
    { on: true, icon: Pencil, label: 'قراءة وتعديل المسودات', hint: 'يكتب الملاحظات ويرتبها وينقل الصور، ويمكنك التراجع عن أي تعديل.' },
    { on: false, icon: Eye, label: 'قراءة فقط', hint: 'يشاهد فحوصاتك وصورها ولا يغيّر شيئًا.' },
  ];

  return (
    <div dir="rtl" className="min-h-dvh bg-[#F8F9FA] flex items-center justify-center p-4">
      <main className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="" className="w-10 h-10 rounded-xl" />
          <span className="font-display font-bold text-[#0F5C4D]">مدوّن</span>
        </div>

        {done ? (
          <p role="status" className="text-sm font-semibold text-[#0F172A] py-6">{done}</p>
        ) : (
          <>
            {asking && (
              <>
                <div className="space-y-1.5">
                  <h1 className="text-xl font-display font-bold text-[#0F172A]">
                    ربط <bdi>{asking.name}</bdi> بفحوصاتك
                  </h1>
                  <p className="text-xs text-[#64748B]">
                    بعد السماح تعود إلى <bdi dir="ltr" className="font-mono">{asking.host}</bdi>
                  </p>
                </div>

                {asking.local && (
                  <div className="flex items-start gap-2 p-3.5 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 text-xs text-[#92400E] leading-relaxed">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>هذا الطلب من برنامج يعمل على هذا الجهاز. لا تسمح به إلا إذا كنت أنت من بدأ الربط الآن.</span>
                  </div>
                )}

                {user && (
                  <>
                    <div role="radiogroup" aria-label="صلاحية البرنامج" className="space-y-2.5">
                      {choices.map((c) => (
                        <button
                          key={c.label}
                          type="button"
                          role="radio"
                          aria-checked={write === c.on}
                          onClick={() => setWrite(c.on)}
                          className={`w-full flex items-start gap-3 p-3.5 rounded-xl border text-right ${
                            write === c.on ? 'border-[#0F5C4D] bg-[#ECFDF5]' : 'border-[#E2E8F0]'
                          }`}
                        >
                          <c.icon className="w-4 h-4 mt-0.5 shrink-0 text-[#0F5C4D]" />
                          <span className="flex-1">
                            <span className="block text-sm font-semibold text-[#0F172A]">{c.label}</span>
                            <span className="block text-xs text-[#475569] mt-0.5 leading-relaxed">{c.hint}</span>
                          </span>
                          {write === c.on && <Check className="w-4 h-4 mt-0.5 shrink-0 text-[#0F5C4D]" />}
                        </button>
                      ))}
                    </div>
                    <ul className="space-y-1.5 text-xs text-[#334155] leading-relaxed">
                      <li className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#16A34A]" />
                        يصل إلى الفحوصات التي أنشأتها أنت، ومعها بيانات عملائها وصورها.
                      </li>
                      <li className="flex items-start gap-2">
                        <X className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#DC2626]" />
                        لا يعتمد ملاحظة، ولا يصدر تقريرًا، ولا يعدّل تقريرًا صادرًا.
                      </li>
                    </ul>
                  </>
                )}
              </>
            )}

            {error && (
              <p role="alert" className="p-3.5 rounded-xl bg-[#FEF2F2] text-xs text-[#B91C1C] leading-relaxed">{error}</p>
            )}

            {asking && user === null && (
              <button type="button" onClick={signIn} className={MAIN}>
                الدخول بحساب Google للمتابعة
              </button>
            )}
            {asking && user && (
              <div className="space-y-2.5">
                <button type="button" disabled={busy} onClick={() => decide(true)} className={MAIN}>
                  السماح بالربط
                </button>
                <button type="button" disabled={busy} onClick={() => decide(false)} className={PLAIN}>
                  رفض
                </button>
                <p className="text-center text-xs text-[#64748B]">
                  <bdi dir="ltr">{user.email}</bdi> ·{' '}
                  <button type="button" onClick={() => signOut(auth)} className="underline underline-offset-2">
                    حساب آخر
                  </button>
                </p>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
