import React, { useState } from 'react';
import { Check, Copy, RotateCcw, Sparkles } from 'lucide-react';

interface CardAiBoxProps {
  /** Fills the note; false when the reply had nothing to fill. */
  onFill: (text: string) => boolean;
  onCopyPrompt: () => Promise<boolean>;
  canUndo: boolean;
  onUndo: () => void;
}

/** The AI reply box of a report card: always open, one line high, fills the note the moment a reply is pasted. */
export const CardAiBox: React.FC<CardAiBoxProps> = ({ onFill, onCopyPrompt, canUndo, onUndo }) => {
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  const fill = (raw: string) => {
    if (raw.trim()) setText(onFill(raw) ? '' : raw);
  };
  const icon = 'w-6 h-6 shrink-0 rounded-md flex items-center justify-center text-[#0F5C4D] hover:bg-[#DCFCE7]';
  return (
    <div className="flex items-center gap-1 h-7 w-[216px] ps-2 pe-0.5 rounded-lg border border-dashed border-[#0F5C4D]/60 bg-[#F0FDF4] focus-within:border-solid focus-within:border-[#0F5C4D]">
      <Sparkles className="w-3.5 h-3.5 shrink-0 text-[#0F5C4D]" aria-hidden="true" />
      <textarea
        rows={1}
        value={text}
        aria-label="رد الذكاء"
        placeholder="الصق رد الذكاء"
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          e.preventDefault();
          fill(e.clipboardData.getData('text'));
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            fill(text);
          }
        }}
        className="flex-1 min-w-0 h-5 leading-5 p-0 resize-none overflow-hidden whitespace-nowrap bg-transparent text-[11px] text-[#0F172A] placeholder:text-[#0F5C4D] focus:outline-none"
      />
      {canUndo && (
        <button type="button" className={icon} onClick={onUndo} title="تراجع عن التعبئة" aria-label="تراجع عن التعبئة">
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      )}
      <button
        type="button"
        className={icon}
        title="انسخ برومبت الملاحظة للذكاء"
        aria-label="انسخ برومبت الملاحظة للذكاء"
        onClick={async () => {
          if (!(await onCopyPrompt())) return;
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
};
