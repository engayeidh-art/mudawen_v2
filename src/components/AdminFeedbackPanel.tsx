import React, { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import {
  adminSaveFeedbackWhatsapp,
  EngineerFeedback,
  fetchFeedbackWhatsapp,
  normalizeWhatsapp,
  subscribeFeedback,
} from '../lib/feedback';
import { errorText } from '../lib/errorText';

const SOURCES = { pdf: 'بعد تحميل PDF', zip: 'بعد تحميل ZIP' };

const Stars: React.FC<{ value: number }> = ({ value }) => (
  <span className="inline-flex" role="img" aria-label={`${value} من 5`}>
    {[1, 2, 3, 4, 5].map((n) => (
      <Star key={n} className={`w-4 h-4 ${n <= value ? 'fill-[#D97706] text-[#D97706]' : 'text-[#CBD5E1]'}`} />
    ))}
  </span>
);

/** What engineers said after exporting, newest first, and the WhatsApp number shown with the question. */
export const AdminFeedbackPanel: React.FC<{ onToast: (msg: string) => void }> = ({ onToast }) => {
  const [list, setList] = useState<EngineerFeedback[] | null>(null);
  const [error, setError] = useState('');
  const [number, setNumber] = useState('');
  const [numberReady, setNumberReady] = useState(false);
  const [numberError, setNumberError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const stop = subscribeFeedback(
      (next) => {
        setError('');
        setList(next);
      },
      (err) => setError(errorText(err))
    );
    fetchFeedbackWhatsapp()
      .then((n) => {
        setNumber(n);
        setNumberReady(true);
      })
      .catch((err) => setNumberError(errorText(err)));
    return stop;
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeWhatsapp(number);
    if (clean === null) {
      setNumberError('الرقم غير صحيح. مثال: 05XXXXXXXX');
      return;
    }
    setNumberError('');
    setSaving(true);
    try {
      await adminSaveFeedbackWhatsapp(clean);
      setNumber(clean);
      onToast(clean ? 'تم حفظ رقم الواتساب، والزر ظاهر الآن مع سؤال التقييم' : 'تم حذف الرقم، وزر الواتساب مخفي');
    } catch (err) {
      setNumberError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const average = list?.length ? list.reduce((sum, f) => sum + f.rating, 0) / list.length : 0;

  return (
    <div className="space-y-4">
      <form onSubmit={save} className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-2 max-w-2xl">
        <label htmlFor="feedback-whatsapp" className="block text-sm font-display font-bold text-[#0F172A]">
          رقم الواتساب الظاهر مع سؤال التقييم
        </label>
        <p className="text-xs text-[#475569]">يظهر للمهندسين بعد تصدير التقرير. إذا كان فارغًا يختفي الزر.</p>
        <div className="flex gap-2">
          <input
            id="feedback-whatsapp"
            type="tel"
            dir="ltr"
            value={number}
            disabled={!numberReady}
            placeholder="05XXXXXXXX"
            onChange={(e) => setNumber(e.target.value)}
            className="flex-1 min-w-0 px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left"
          />
          <button
            type="submit"
            disabled={saving || !numberReady}
            className="px-5 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] disabled:opacity-50"
          >
            حفظ
          </button>
        </div>
        {numberError && <p role="alert" className="text-xs text-[#DC2626]">{numberError}</p>}
      </form>

      <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-display font-bold text-[#0F172A]">آراء المهندسين</h2>
          {average > 0 && (
            <div className="flex items-center gap-2 text-xs text-[#475569]">
              <Stars value={Math.round(average)} />
              <span>
                المتوسط <b className="font-mono text-[#0F172A]">{average.toFixed(1)}</b> من {list!.length} تقييم
              </span>
            </div>
          )}
        </div>
        {error ? (
          <p role="alert" className="p-6 text-sm text-[#DC2626]">{error}</p>
        ) : !list ? (
          <p className="p-6 text-sm text-[#64748B]">جاري التحميل...</p>
        ) : list.length === 0 ? (
          <p className="p-6 text-sm text-[#64748B]">لا توجد آراء بعد. تظهر هنا أول ما يقيّم مهندس تجربته بعد تصدير تقرير.</p>
        ) : (
          <ul className="divide-y divide-[#E2E8F0]">
            {list.map((f) => (
              <li key={f.id} className="p-5 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Stars value={f.rating} />
                  <span className="text-sm font-semibold text-[#0F172A]">{f.userName}</span>
                  <span className="text-xs text-[#64748B]">
                    {f.createdAt?.toDate().toLocaleString('ar-SA-u-nu-latn-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' })}
                    {' · '}
                    {SOURCES[f.source]}
                  </span>
                </div>
                {f.comment && <p className="text-sm text-[#334155] leading-relaxed break-words">{f.comment}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
