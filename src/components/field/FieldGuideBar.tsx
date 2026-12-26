import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, LayoutGrid, X } from 'lucide-react';
import { GuideStep, nextOpenStop } from '../../lib/fieldGuide';
import { componentIcon } from './componentIcons';

export interface FieldGuide {
  on: boolean;
  steps: GuideStep[];
  /** The stop on screen; equal to steps.length once the room is done. */
  at: number;
  /** Labels of the stops finished with «تم». */
  finished: string[];
  room: string;
  nextRoom: string | null;
  onToggle: (on: boolean) => void;
  onGo: (at: number) => void;
  onFinish: () => void;
  onNextRoom: () => void;
}

/** Every stop of the room at once: a tap goes straight to it. */
const StopsSheet: React.FC<{ guide: FieldGuide; onClose: () => void }> = ({ guide, onClose }) => {
  const { steps, at, finished, room, nextRoom, onGo, onNextRoom, onToggle } = guide;
  return createPortal(
    <div className="fixed inset-0 z-[90] bg-black/60 flex items-end" dir="rtl" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="كل العناصر"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg mx-auto max-h-[88dvh] flex flex-col rounded-t-3xl bg-white dark:bg-[#131C24] text-[#0F172A] dark:text-[#F1F5F9]"
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
          <div className="min-w-0">
            <div className="text-lg font-display font-bold truncate">{room}</div>
            <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              تم {steps.filter((s) => finished.includes(s.label)).length} من {steps.length}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق القائمة"
            className="w-11 h-11 rounded-xl bg-[#F1F4F6] dark:bg-[#1E293B] flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 px-4 pb-3 overflow-y-auto">
          {steps.map((s, i) => {
            const Icon = componentIcon(s.component);
            const done = finished.includes(s.label);
            const here = i === at;
            return (
              <button
                key={s.label}
                type="button"
                aria-current={here ? 'step' : undefined}
                onClick={() => {
                  onGo(i);
                  onClose();
                }}
                className={`min-h-[60px] px-3 rounded-2xl border-2 flex items-center gap-2.5 text-start text-[15px] font-bold leading-tight active:scale-[0.98] transition-transform ${
                  here
                    ? 'bg-[#0F5C4D] border-[#0F5C4D] text-white'
                    : done
                    ? 'bg-[#F0FDF4] dark:bg-[#12302B] border-[#16A34A]/40'
                    : 'bg-white dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240]'
                }`}
              >
                <Icon className={`w-5 h-5 shrink-0 ${here ? '' : 'text-[#64748B] dark:text-[#94A3B8]'}`} aria-hidden="true" />
                <span className="flex-1 min-w-0">{s.label}</span>
                {done && <Check className={`w-5 h-5 shrink-0 ${here ? '' : 'text-[#16A34A]'}`} aria-label="تم" />}
              </button>
            );
          })}
        </div>
        <div className="flex gap-2 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-[#E2E8F0] dark:border-[#243240]">
          {nextRoom && (
            <button
              type="button"
              onClick={() => {
                onNextRoom();
                onClose();
              }}
              className="flex-1 min-w-0 min-h-[48px] px-3 rounded-2xl bg-[#F1F4F6] dark:bg-[#1E293B] text-sm font-bold truncate"
            >
              الغرفة التالية: {nextRoom}
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggle(false)}
            className="min-h-[48px] px-4 rounded-2xl border border-[#CBD5E1] dark:border-[#334155] text-sm font-bold whitespace-nowrap"
          >
            إيقاف التوجيه
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

/** Sits above the shutter: says what to shoot now, «تم» moves on, and the list jumps anywhere. */
export const FieldGuideBar: React.FC<{ guide: FieldGuide; pendingShots: number; onPickNote: () => void }> = ({
  guide,
  pendingShots,
  onPickNote,
}) => {
  const { steps, at, finished, room, nextRoom, onGo, onFinish, onNextRoom } = guide;
  const [listOpen, setListOpen] = useState(false);
  const step = steps[at];
  const after = step ? steps[nextOpenStop(steps, finished, at)] : undefined;
  const skipped = step ? 0 : steps.filter((s) => !finished.includes(s.label)).length;

  return (
    <div className="max-w-lg mx-auto mb-3 space-y-2 text-white">
      <div className="flex items-center gap-1" aria-hidden="true">
        {steps.map((s, i) => (
          <span
            key={s.label}
            className={`h-1.5 flex-1 rounded-full ${
              i === at ? 'bg-white' : finished.includes(s.label) ? 'bg-[#4ADE80]' : 'bg-white/20'
            }`}
          />
        ))}
      </div>
      <div className="text-center" aria-live="polite">
        <span className="text-lg font-display font-bold leading-tight">{step ? step.label : `اكتملت: ${room}`}</span>
        <span className="ms-2 text-xs text-white/75">
          {step ? `${at + 1} من ${steps.length}` : skipped ? `متبقٍ ${skipped} لم تكتمل` : ''}
        </span>
      </div>
      {/* Back at the right, the approval in the middle, all the items at the left */}
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          onClick={() => onGo(at - 1)}
          disabled={at === 0}
          aria-label="العنصر السابق"
          className="w-14 min-h-[56px] rounded-2xl bg-white/10 flex items-center justify-center shrink-0 active:scale-95 transition-transform disabled:opacity-25"
        >
          <ArrowRight className="w-6 h-6" />
        </button>
        {step || pendingShots > 0 ? (
          <button
            type="button"
            // Shots without a note yet are never left behind: pick their note first
            onClick={() => (pendingShots > 0 ? onPickNote() : onFinish())}
            className={`flex-1 min-w-0 min-h-[56px] px-3 rounded-2xl font-bold flex flex-col items-center justify-center leading-tight active:scale-[0.98] transition-transform ${
              pendingShots > 0 ? 'bg-white text-[#0F172A]' : 'bg-[#0F5C4D] text-white'
            }`}
          >
            {pendingShots > 0 ? (
              <span className="text-base">اختر ملاحظة الصورة</span>
            ) : (
              <>
                <span className="text-lg inline-flex items-center gap-1.5">
                  <Check className="w-5 h-5 shrink-0" />
                  تم
                </span>
                <span className="max-w-full text-[13px] font-semibold text-white/85 truncate">
                  {after ? `التالي: ${after.label}` : 'آخر عنصر في الغرفة'}
                </span>
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={onNextRoom}
            disabled={!nextRoom}
            className="flex-1 min-w-0 min-h-[56px] px-3 rounded-2xl bg-[#0F5C4D] text-white font-bold flex flex-col items-center justify-center leading-tight active:scale-[0.98] transition-transform disabled:opacity-40"
          >
            <span className="text-lg">{nextRoom ? 'الغرفة التالية' : 'اكتملت الجولة'}</span>
            {nextRoom && <span className="max-w-full text-[13px] font-semibold text-white/85 truncate">{nextRoom}</span>}
          </button>
        )}
        <button
          type="button"
          onClick={() => setListOpen(true)}
          aria-label="كل العناصر"
          className="w-14 min-h-[56px] rounded-2xl bg-white/10 flex items-center justify-center shrink-0 active:scale-95 transition-transform"
        >
          <LayoutGrid className="w-6 h-6" />
        </button>
      </div>
      {listOpen && <StopsSheet guide={guide} onClose={() => setListOpen(false)} />}
    </div>
  );
};
