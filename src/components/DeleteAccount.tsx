import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { auth } from '../lib/firebase';
import { deleteAccount, deleteAccountError } from '../lib/deleteAccount';

const WORD = 'حذف';

/** «حذف الحساب» in the settings of the office and the field app. */
export const DeleteAccount = () => {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const close = () => {
    if (busy) return;
    setOpen(false);
    setTyped('');
    setError('');
  };

  const run = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setBusy(true);
    setError('');
    try {
      await deleteAccount(user);
    } catch (err) {
      console.error('Account deletion failed', err);
      setError(deleteAccountError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full min-h-[46px] px-4 rounded-xl text-[#DC2626] dark:text-[#F87171] text-xs font-semibold flex items-center justify-center gap-2"
      >
        <Trash2 className="w-4 h-4" />
        <span>حذف الحساب</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-[90] bg-[#0F172A]/60 flex items-center justify-center p-4" onClick={close}>
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="حذف الحساب"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] p-6 space-y-4 text-[#0F172A] dark:text-[#F1F5F9]"
          >
            <h2 className="text-base font-display font-bold">حذف الحساب نهائياً؟</h2>
            <ul className="list-disc pr-5 space-y-1.5 text-sm leading-relaxed text-[#475569] dark:text-[#CBD5E1]">
              <li>تُحذف كل تقاريرك وصورها وعملاؤك ونصوصك.</li>
              <li>تتوقف روابط التقارير ورموز التحقق التي مع عملائك.</li>
              <li>تُغلق صفحتك التعريفية إن كانت لديك.</li>
              <li>يضيع ما بقي من الاشتراك والرصيد.</li>
              <li>لا يمكن استرجاع شيء بعد الحذف.</li>
            </ul>
            <label className="block text-sm font-semibold">
              اكتب «{WORD}» للمتابعة، ثم سجّل الدخول مرة أخرى للتأكيد
              <input
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                className="mt-2 w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-transparent text-base focus:outline-none focus:border-[#DC2626]"
              />
            </label>
            {error && <p role="alert" className="text-sm text-[#DC2626] dark:text-[#F87171]">{error}</p>}
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={close} disabled={busy} className="min-h-[44px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-sm font-semibold disabled:opacity-50">
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void run()}
                disabled={busy || typed.trim() !== WORD}
                className="min-h-[44px] px-4 rounded-xl bg-[#DC2626] text-white text-sm font-semibold disabled:opacity-40"
              >
                {busy ? 'جارٍ الحذف...' : 'حذف الحساب'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
