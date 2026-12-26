import React, { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** The big photo of a report card: arrows at its sides, or Shift + the mouse wheel, go through the note's photos. */
export const CardPhotoPager: React.FC<{
  count: number;
  index: number;
  onIndex: (i: number) => void;
  children: React.ReactNode;
}> = ({ count, index, onIndex, children }) => {
  const box = useRef<HTMLDivElement | null>(null);
  const now = useRef({ count, index, onIndex });
  now.current = { count, index, onIndex };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let sum = 0;
    let last = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.shiftKey) return;
      e.preventDefault(); // with Shift the browser would scroll sideways
      const t = Date.now();
      if (t - last > 250) sum = 0;
      last = t;
      sum += e.deltaY || e.deltaX; // some browsers turn it into a sideways wheel
      if (Math.abs(sum) < 40) return;
      const { count: n, index: i, onIndex: go } = now.current;
      const next = Math.max(0, Math.min(n - 1, i + (sum > 0 ? 1 : -1)));
      sum = 0;
      if (next !== i) go(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const arrow =
    'absolute top-1/2 -translate-y-1/2 w-9 h-11 rounded-xl bg-black/55 hover:bg-black/75 text-white flex items-center justify-center disabled:opacity-25 disabled:cursor-default';
  return (
    <div ref={box} className="relative w-full h-full">
      {children}
      {count > 1 && (
        <>
          <button
            type="button"
            aria-label="الصورة السابقة"
            disabled={index === 0}
            onClick={() => onIndex(index - 1)}
            className={`${arrow} right-1.5`}
          >
            <ChevronRight className="w-5 h-5" />
          </button>
          <button
            type="button"
            aria-label="الصورة التالية"
            title="أو Shift مع عجلة الماوس"
            disabled={index === count - 1}
            onClick={() => onIndex(index + 1)}
            className={`${arrow} left-1.5`}
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        </>
      )}
    </div>
  );
};

export type CardPhotoSize = 'sm' | 'md' | 'lg';
/** Photo sizes of the report's cards: the open card's photo, its columns, and the small photos. */
export const CARD_PHOTO_SIZES: Record<
  CardPhotoSize,
  { label: string; photo: string; col: string; form: string; thumb: string; folded: string }
> = {
  sm: { label: 'صغير', photo: 'h-[220px]', col: 'xl:col-span-5', form: 'xl:col-span-7', thumb: 'w-14 h-12', folded: 'w-14 h-11' },
  md: { label: 'وسط', photo: 'h-[380px]', col: 'xl:col-span-6', form: 'xl:col-span-6', thumb: 'w-20 h-20', folded: 'w-24 h-20' },
  lg: { label: 'كبير', photo: 'h-[min(72vh,640px)]', col: 'xl:col-span-7', form: 'xl:col-span-5', thumb: 'w-24 h-28', folded: 'w-36 h-32' },
};
const SIZE_KEY = 'mudawen.card.photo';
export function readCardPhotoSize(): CardPhotoSize {
  try {
    const v = localStorage.getItem(SIZE_KEY);
    return v === 'md' || v === 'lg' ? v : 'sm';
  } catch {
    return 'sm';
  }
}

export const CardPhotoSizePicker: React.FC<{ value: CardPhotoSize; onChange: (v: CardPhotoSize) => void }> = ({
  value,
  onChange,
}) => (
  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#F1F4F6]" role="group" aria-label="حجم الصور">
    <span className="px-1.5 text-[11px] text-[#64748B]">الصور</span>
    {(Object.keys(CARD_PHOTO_SIZES) as CardPhotoSize[]).map((s) => (
      <button
        key={s}
        type="button"
        aria-pressed={value === s}
        onClick={() => {
          onChange(s);
          try {
            localStorage.setItem(SIZE_KEY, s);
          } catch {
            // storage blocked: the size holds until the page closes
          }
        }}
        className={`px-2 py-1 rounded-md text-[11px] font-medium ${
          value === s ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B] hover:text-[#0F172A]'
        }`}
      >
        {CARD_PHOTO_SIZES[s].label}
      </button>
    ))}
  </div>
);
