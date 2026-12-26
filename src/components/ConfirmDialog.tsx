import React, { useEffect } from 'react';

/** One question before a step that matters; the safe answer has the focus. */
export const ConfirmDialog: React.FC<{
  title: string;
  text: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}> = ({ title, text, confirmLabel, busy, onConfirm, onClose }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-md p-6 space-y-3"
      >
        <h2 className="text-base font-display font-bold text-[#0F172A]">{title}</h2>
        <p className="text-sm text-[#475569] leading-relaxed">{text}</p>
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#334155] hover:bg-[#F8F9FA]"
          >
            إلغاء
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="h-9 px-4 rounded-lg bg-[#DC2626] text-white text-xs font-semibold hover:bg-[#B91C1C] disabled:opacity-50"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
