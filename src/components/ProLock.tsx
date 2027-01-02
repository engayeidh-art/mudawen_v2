import React from 'react';
import { Lock } from 'lucide-react';
import { isIosApp, withoutSelling } from '../lib/nativeApp';

/** Says that something comes with «محترف», with the way to it (nothing is sold in the iPhone app). */
export const ProLock: React.FC<{ text: string; onOpenBilling?: () => void }> = ({ text, onOpenBilling }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F1F4F6]">
    <span className="flex items-start gap-2 text-xs text-[#334155] leading-relaxed">
      <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#64748B]" />
      <span>{withoutSelling(text)}</span>
    </span>
    {onOpenBilling && !isIosApp && (
      <button
        type="button"
        onClick={onOpenBilling}
        className="px-3.5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
      >
        عرض الباقات
      </button>
    )}
  </div>
);
