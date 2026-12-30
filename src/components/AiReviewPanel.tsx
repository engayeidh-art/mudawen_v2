import React from 'react';
import { Sparkles, X } from 'lucide-react';
import { AiReview, DefectItem } from '../types/mudawwin';

/** What the connected AI assistant did and what it wants the engineer to confirm, above the notes. */
export const AiReviewPanel: React.FC<{
  review: AiReview;
  notes: DefectItem[]; // in report order
  onOpen: (id: string) => void;
  onClose: () => void;
}> = ({ review, notes, onOpen, onClose }) => (
  <section aria-label="تسليم الذكاء الاصطناعي" className="mb-4 bg-white border border-[#0F5C4D]/35 rounded-2xl p-4 text-xs leading-relaxed">
    <div className="flex items-start gap-2.5">
      <Sparkles className="w-4 h-4 mt-0.5 shrink-0 text-[#0F5C4D]" />
      <div className="flex-1 min-w-0">
        <h3 className="text-sm font-semibold text-[#0F172A]">
          جهّزه <bdi>{review.by}</bdi> لتدقيقك
        </h3>
        <p className="mt-0.5 text-[#475569] whitespace-pre-line">{review.summary}</p>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="إخفاء"
        title="إخفاء"
        className="w-9 h-9 -mt-1.5 rounded-lg inline-flex items-center justify-center text-[#64748B] hover:bg-[#F1F4F6]"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
    {review.questions.length > 0 && (
      <ul className="mt-3 pt-3 border-t border-[#E2E8F0] max-h-64 overflow-y-auto space-y-1.5">
        {review.questions.map((q, i) => {
          const at = q.noteId ? notes.findIndex((n) => n.id === q.noteId) : -1;
          return (
            <li key={i} className="flex items-start justify-between gap-3 text-[#0F172A]">
              <span>{q.text}</span>
              {at >= 0 && (
                <button
                  type="button"
                  onClick={() => onOpen(notes[at].id)}
                  className="shrink-0 h-8 px-3 rounded-lg bg-[#ECFDF5] text-[#0F5C4D] font-semibold hover:bg-[#D1FAE5]"
                >
                  الملاحظة {at + 1}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    )}
  </section>
);
