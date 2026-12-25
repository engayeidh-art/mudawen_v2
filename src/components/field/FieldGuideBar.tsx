import React from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import { GuideStep } from '../../lib/fieldGuide';

export interface FieldGuide {
  on: boolean;
  steps: GuideStep[];
  /** Stops finished in this room; equal to steps.length once the room is done. */
  done: number;
  room: string;
  nextRoom: string | null;
  onToggle: (on: boolean) => void;
  onStep: (done: number) => void;
  onNextRoom: () => void;
}

/** Sits above the shutter: says what to shoot now, and «تم» moves to the next item. */
export const FieldGuideBar: React.FC<{ guide: FieldGuide; pendingShots: number; onPickNote: () => void }> = ({
  guide,
  pendingShots,
  onPickNote,
}) => {
  const { steps, done, room, nextRoom, onStep, onNextRoom, onToggle } = guide;
  const step = steps[done];
  const after = steps[done + 1];

  return (
    <div className="max-w-lg mx-auto mb-3 space-y-2 text-white">
      <div className="flex items-center gap-1" aria-hidden="true">
        {steps.map((s, i) => (
          <span
            key={s.label}
            className={`h-1.5 flex-1 rounded-full ${i < done ? 'bg-[#4ADE80]' : i === done ? 'bg-white' : 'bg-white/20'}`}
          />
        ))}
      </div>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onStep(done - 1)}
          disabled={done === 0}
          aria-label="العنصر السابق"
          className="w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center shrink-0 disabled:opacity-25"
        >
          <ArrowRight className="w-5 h-5" />
        </button>
        <div className="min-w-0 text-center" aria-live="polite">
          <div className="text-xl font-display font-bold truncate leading-tight">
            {step ? step.label : `خلصت ${room}`}
          </div>
          <div className="text-xs text-white/75">{step ? `${done + 1} من ${steps.length}` : 'كل العناصر تمت'}</div>
        </div>
        <button
          type="button"
          onClick={() => onToggle(false)}
          aria-label="إيقاف التوجيه"
          className="w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
      {step || pendingShots > 0 ? (
        <button
          type="button"
          // Shots without a note yet are never left behind: pick their note first
          onClick={() => (pendingShots > 0 ? onPickNote() : onStep(done + 1))}
          className={`w-full min-h-[52px] rounded-2xl text-base font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-transform ${
            pendingShots > 0 ? 'bg-white text-[#0F172A]' : 'bg-[#0F5C4D] text-white'
          }`}
        >
          {pendingShots > 0 ? (
            <span>اختر ملاحظة الصورة</span>
          ) : (
            <>
              <Check className="w-5 h-5 shrink-0" />
              <span className="truncate">{after ? `تم — التالي: ${after.label}` : 'تم — خلصت الغرفة'}</span>
            </>
          )}
        </button>
      ) : (
        nextRoom && (
          <button
            type="button"
            onClick={onNextRoom}
            className="w-full min-h-[52px] rounded-2xl bg-[#0F5C4D] text-white text-base font-bold px-3 truncate active:scale-[0.98] transition-transform"
          >
            الغرفة التالية: {nextRoom}
          </button>
        )
      )}
    </div>
  );
};
