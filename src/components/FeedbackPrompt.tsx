import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle, Star, X } from 'lucide-react';
import type { UserProfile } from '../types/mudawwin';
import {
  FEEDBACK_COMMENT_MAX,
  FeedbackAsk,
  fetchFeedbackWhatsapp,
  isFeedbackDue,
  onFeedbackAsk,
  quietFeedback,
  sendFeedback,
  whatsappLink,
} from '../lib/feedback';

const WORDS = ['', 'سيئة', 'أقل من المتوقع', 'مقبولة', 'جيدة', 'ممتازة'];

/** A small card after a successful export. It never blocks the work behind it. */
export const FeedbackPrompt: React.FC<{ profile: UserProfile }> = ({ profile }) => {
  const [ask, setAsk] = useState<FeedbackAsk | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [state, setState] = useState<'ask' | 'sending' | 'sent' | 'waiting' | 'failed'>('ask');
  const open = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = onFeedbackAsk((next) => {
      if (open.current || !isFeedbackDue(profile.uid)) return;
      open.current = true;
      fetchFeedbackWhatsapp().then(setWhatsapp, () => setWhatsapp(''));
      // Let the "file is ready" message be read first
      timer = setTimeout(() => {
        setRating(0);
        setComment('');
        setState('ask');
        setAsk(next);
      }, 1500);
    });
    return () => {
      stop();
      clearTimeout(timer);
      open.current = false;
    };
  }, [profile.uid]);

  if (!ask) return null;

  const done = state === 'sent' || state === 'waiting';
  const close = () => {
    if (!done) quietFeedback(profile.uid, 'closed');
    open.current = false;
    setAsk(null);
  };
  const send = async () => {
    setState('sending');
    try {
      const result = await sendFeedback(profile, ask, rating, comment);
      quietFeedback(profile.uid, 'answered');
      setState(result);
    } catch {
      setState('failed');
    }
  };

  return (
    <section
      aria-label="تقييم التجربة"
      dir="rtl"
      className="no-print fixed z-[60] inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] sm:inset-x-auto sm:left-5 sm:bottom-5 sm:w-[22rem] bg-white dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-[#334155] rounded-2xl shadow-xl p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div role={done ? 'status' : undefined}>
          <h2 className="text-sm font-display font-bold text-[#0F172A] dark:text-white">
            {state === 'sent' ? 'شكرًا لك، وصلنا رأيك' : state === 'waiting' ? 'شكرًا لك' : 'كيف كانت تجربتك مع مدوّن؟'}
          </h2>
          {state === 'waiting' && (
            <p className="text-xs text-[#475569] dark:text-[#CBD5E1] mt-1">حُفظ رأيك، وسيُرسل عند عودة الاتصال.</p>
          )}
        </div>
        <button
          type="button"
          onClick={close}
          aria-label="إغلاق"
          className="w-11 h-11 -m-2.5 shrink-0 flex items-center justify-center rounded-xl text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {!done && (
        <>
          <div className="flex items-center gap-1" role="group" aria-label="التقييم من 5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setRating(n)}
                aria-label={`${n} من 5، ${WORDS[n]}`}
                aria-pressed={rating === n}
                className="w-11 h-11 flex items-center justify-center rounded-xl hover:bg-[#F1F4F6] dark:hover:bg-[#1E293B]"
              >
                <Star
                  className={`w-6 h-6 ${n <= rating ? 'fill-[#D97706] text-[#D97706]' : 'text-[#94A3B8]'}`}
                />
              </button>
            ))}
            <span className="text-xs text-[#475569] dark:text-[#CBD5E1] ms-1">{WORDS[rating]}</span>
          </div>

          {rating > 0 && (
            <>
              <input
                type="text"
                value={comment}
                maxLength={FEEDBACK_COMMENT_MAX}
                onChange={(e) => setComment(e.target.value)}
                aria-label="تعليقك"
                placeholder={rating <= 3 ? 'ما الذي ينقصك؟ (اختياري)' : 'تعليقك (اختياري)'}
                className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#475569] bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white text-base sm:text-sm"
              />
              {state === 'failed' && (
                <p role="alert" className="text-xs text-[#DC2626] dark:text-[#FCA5A5]">
                  تعذّر إرسال رأيك. حاول مرة أخرى.
                </p>
              )}
              <button
                type="button"
                onClick={send}
                disabled={state === 'sending'}
                className="w-full min-h-[44px] rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-sm font-semibold disabled:opacity-60"
              >
                {state === 'sending' ? 'جاري الإرسال...' : 'إرسال'}
              </button>
            </>
          )}
        </>
      )}

      {whatsapp && (
        <a
          href={whatsappLink(whatsapp)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 min-h-[44px] rounded-xl border border-[#CBD5E1] dark:border-[#475569] text-sm font-semibold text-[#0F5C4D] dark:text-[#5EEAD4] hover:bg-[#F1F4F6] dark:hover:bg-[#1E293B]"
        >
          <MessageCircle className="w-4 h-4" />
          <span>راسلنا على واتساب</span>
        </a>
      )}
    </section>
  );
};
