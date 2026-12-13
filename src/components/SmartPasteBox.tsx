import React, { useState } from 'react';
import { Check, Copy, RotateCcw, Sparkles } from 'lucide-react';
import { NotesLibraryData } from '../types/mudawwin';
import {
  AI_FIELD_LABELS,
  AiUpdatableFieldKey,
  SingleDefectPromptContext,
  SingleDefectSmartParseResult,
  buildSingleDefectSmartPrompt,
  parseSingleDefectSmartText,
} from '../lib/aiCopyPasteHelper';

interface SmartPasteBoxProps {
  context: SingleDefectPromptContext;
  notesLibrary: NotesLibraryData;
  onFillFields: (parsed: SingleDefectSmartParseResult) => void;
  canUndo: boolean;
  onUndo: () => void;
  onToast?: (msg: string) => void;
}

export const SmartPasteBox: React.FC<SmartPasteBoxProps> = ({
  context,
  notesLibrary,
  onFillFields,
  canUndo,
  onUndo,
  onToast,
}) => {
  const [rawText, setRawText] = useState('');
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusError, setStatusError] = useState(false);

  const handleCopyPrompt = async () => {
    const prompt = buildSingleDefectSmartPrompt(context, notesLibrary);
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      onToast?.('تم نسخ برومبت الملاحظة — الصقه في ChatGPT أو Gemini');
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = prompt;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopied(true);
        onToast?.('تم نسخ برومبت الملاحظة — الصقه في ChatGPT أو Gemini');
        window.setTimeout(() => setCopied(false), 2400);
      } catch {
        onToast?.('تعذر النسخ التلقائي للحافظة');
      }
    }
  };

  const handleParseAndFill = () => {
    if (!rawText.trim()) {
      setStatusError(true);
      setStatusMessage('الصق النص أولاً ثم اضغط «عبّي الحقول».');
      return;
    }
    const parsed = parseSingleDefectSmartText(rawText, notesLibrary);
    if (parsed.filledFields.length === 0) {
      setStatusError(true);
      setStatusMessage('لم يتم العثور على قيم صالحة للتعبئة في النص الملصق.');
      return;
    }
    onFillFields(parsed);
    setStatusError(false);
    const names = parsed.filledFields
      .map((f: AiUpdatableFieldKey) => AI_FIELD_LABELS[f])
      .join('، ');
    setStatusMessage(`تمت تعبئة (${parsed.filledFields.length}): ${names}`);
  };

  const handleUndoClick = () => {
    onUndo();
    setStatusError(false);
    setStatusMessage('تم التراجع واستعادة القيم السابقة.');
  };

  return (
    <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B1117] border border-[#0F5C4D]/30 dark:border-[#34D399]/30 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor="smart-paste-textarea"
          className="flex items-center gap-1.5 text-xs font-bold text-[#0F5C4D] dark:text-[#34D399]"
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>تعبئة ذكية — الصق النص هنا</span>
        </label>

        <button
          type="button"
          onClick={handleCopyPrompt}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors shrink-0 ${
            copied
              ? 'border-[#16A34A] bg-[#F0FDF4] dark:bg-[#16A34A]/20 text-[#15803D] dark:text-[#4ADE80]'
              : 'border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#131C24] text-[#334155] dark:text-[#CBD5E1] hover:border-[#0F5C4D] hover:text-[#0F5C4D]'
          }`}
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5" />
              <span>تم نسخ البرومبت</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>انسخ برومبت للذكاء</span>
            </>
          )}
        </button>
      </div>

      <textarea
        id="smart-paste-textarea"
        rows={4}
        value={rawText}
        onChange={(e) => {
          setRawText(e.target.value);
          if (statusError) setStatusMessage(null);
        }}
        placeholder={`الصق رد ChatGPT أو Gemini أو نص ملاحظتك بأي ترتيب...\nمثال:\nالعنوان: تسريب أسفل المغسلة\nالقسم: سباكة\nنوع الإجراء: لازم\nالوصف: آثار مياه وتلف في الخشب أسفل المغسلة.`}
        className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#131C24] text-xs leading-relaxed text-[#0F172A] dark:text-[#F1F5F9] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F5C4D]"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleParseAndFill}
            className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-semibold flex items-center gap-1.5 active:scale-[0.98] transition-all"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>عبّي الحقول</span>
          </button>

          {canUndo && (
            <button
              type="button"
              onClick={handleUndoClick}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#131C24] text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] hover:border-[#DC2626] hover:text-[#DC2626] flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>تراجع</span>
            </button>
          )}
        </div>

        {statusMessage && (
          <span
            className={`text-[11px] font-medium ${
              statusError
                ? 'text-[#DC2626] dark:text-[#F87171]'
                : 'text-[#0F5C4D] dark:text-[#34D399]'
            }`}
          >
            {statusMessage}
          </span>
        )}
      </div>
    </div>
  );
};
