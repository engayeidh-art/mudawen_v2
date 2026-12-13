import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ClipboardCheck,
  Copy,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { DefectItem, NotesLibraryData } from '../types/mudawwin';
import {
  AiDefectProposal,
  AiUndoSnapshotEntry,
  buildAiFillPrompt,
  buildUndoSnapshotForProposals,
  parseAiFillResponse,
} from '../lib/aiCopyPasteHelper';

export type AiFillScope = 'all' | 'selected' | 'single';

interface AiCopyPasteModalProps {
  allDefects: DefectItem[];
  selectedDefectIds: Set<string>;
  initialScope: AiFillScope;
  singleDefect?: DefectItem | null;
  notesLibrary: NotesLibraryData;
  onApplyProposals: (
    proposals: AiDefectProposal[],
    undoSnapshot: AiUndoSnapshotEntry[]
  ) => Promise<void>;
  canUndo: boolean;
  onUndoLastApply: () => Promise<void>;
  onClose: () => void;
  onToast: (message: string) => void;
}

export const AiCopyPasteModal: React.FC<AiCopyPasteModalProps> = ({
  allDefects,
  selectedDefectIds,
  initialScope,
  singleDefect = null,
  notesLibrary,
  onApplyProposals,
  canUndo,
  onUndoLastApply,
  onClose,
  onToast,
}) => {
  const [scope, setScope] = useState<AiFillScope>(initialScope);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [pastedResponse, setPastedResponse] = useState('');
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [applyingAll, setApplyingAll] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [appliedDefectIds, setAppliedDefectIds] = useState<Set<string>>(() => new Set());

  const selectedDefects = useMemo(
    () => allDefects.filter((d) => selectedDefectIds.has(d.id)),
    [allDefects, selectedDefectIds]
  );

  const targetDefects = useMemo<DefectItem[]>(() => {
    if (scope === 'single' && singleDefect) return [singleDefect];
    if (scope === 'selected' && selectedDefects.length > 0) return selectedDefects;
    return allDefects;
  }, [scope, singleDefect, selectedDefects, allDefects]);

  const generatedPrompt = useMemo(
    () => buildAiFillPrompt(targetDefects, notesLibrary),
    [targetDefects, notesLibrary]
  );

  const parseResult = useMemo(() => {
    if (!pastedResponse.trim()) return null;
    return parseAiFillResponse(pastedResponse, targetDefects, notesLibrary);
  }, [pastedResponse, targetDefects, notesLibrary]);

  const applicableProposals = useMemo(
    () =>
      (parseResult?.proposals || []).filter(
        (p) => p.hasAnyChange && !appliedDefectIds.has(p.defect.id)
      ),
    [parseResult, appliedDefectIds]
  );

  const handleCopyPrompt = async () => {
    if (targetDefects.length === 0) {
      onToast('لا توجد ملاحظات لنسخها.');
      return;
    }
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopiedPrompt(true);
      onToast(`تم نسخ برومبت ${targetDefects.length} ملاحظة للحافظة`);
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      // Fallback copy via hidden textarea
      try {
        const ta = document.createElement('textarea');
        ta.value = generatedPrompt;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopiedPrompt(true);
        onToast(`تم نسخ برومبت ${targetDefects.length} ملاحظة للحافظة`);
        window.setTimeout(() => setCopiedPrompt(false), 2500);
      } catch {
        onToast('تعذر النسخ التلقائي — افتح معاينة البرومبت وانسخه يدوياً.');
        setShowPromptPreview(true);
      }
    }
  };

  const handleApplyOne = async (proposal: AiDefectProposal) => {
    if (!proposal.hasAnyChange) return;
    setApplyingId(proposal.defect.id);
    try {
      const snapshot = buildUndoSnapshotForProposals([proposal]);
      await onApplyProposals([proposal], snapshot);
      setAppliedDefectIds((prev) => {
        const next = new Set(prev);
        next.add(proposal.defect.id);
        return next;
      });
    } finally {
      setApplyingId(null);
    }
  };

  const handleApplyAll = async () => {
    if (applicableProposals.length === 0) return;
    setApplyingAll(true);
    try {
      const snapshot = buildUndoSnapshotForProposals(applicableProposals);
      await onApplyProposals(applicableProposals, snapshot);
      setAppliedDefectIds((prev) => {
        const next = new Set(prev);
        applicableProposals.forEach((p) => next.add(p.defect.id));
        return next;
      });
    } finally {
      setApplyingAll(false);
    }
  };

  const handleUndo = async () => {
    setUndoing(true);
    try {
      await onUndoLastApply();
      setAppliedDefectIds(new Set());
    } finally {
      setUndoing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243240] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#0F5C4D] dark:text-[#34D399] shrink-0" />
              <h2 className="text-base font-display font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                تعبئة بالذكاء (نسخ ولصق)
              </h2>
            </div>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
              انسخ البرومبت الجاهز إلى ChatGPT أو Gemini، ثم الصق الرد هنا لمراجعته وتوزيعه تلقائياً على الحقول.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#64748B] hover:bg-[#F1F4F6] dark:hover:bg-[#1E293B]"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Step 1: Scope & Copy Prompt */}
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-md bg-[#0F5C4D] text-white text-xs font-bold flex items-center justify-center">
                  1
                </span>
                <span className="text-sm font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                  نسخ برومبت الملاحظات
                </span>
              </div>

              {scope !== 'single' ? (
                <div className="flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240]">
                  <button
                    type="button"
                    onClick={() => {
                      setScope('all');
                      setAppliedDefectIds(new Set());
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                      scope === 'all'
                        ? 'bg-[#0F5C4D] text-white'
                        : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A]'
                    }`}
                  >
                    كل الملاحظات ({allDefects.length})
                  </button>
                  <button
                    type="button"
                    disabled={selectedDefects.length === 0}
                    onClick={() => {
                      setScope('selected');
                      setAppliedDefectIds(new Set());
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors disabled:opacity-40 ${
                      scope === 'selected'
                        ? 'bg-[#0F5C4D] text-white'
                        : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A]'
                    }`}
                  >
                    الملاحظات المحددة ({selectedDefects.length})
                  </button>
                </div>
              ) : singleDefect ? (
                <span className="text-xs font-semibold text-[#0F5C4D] dark:text-[#34D399]">
                  ملاحظة واحدة: {singleDefect.floor}
                  {singleDefect.room && singleDefect.room !== singleDefect.floor
                    ? ` › ${singleDefect.room}`
                    : ''}{' '}
                  — {singleDefect.title || 'بدون عنوان'}
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleCopyPrompt}
                disabled={targetDefects.length === 0}
                className="px-4 py-2.5 rounded-lg bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-50"
              >
                {copiedPrompt ? (
                  <>
                    <ClipboardCheck className="w-4 h-4" />
                    <span>تم نسخ البرومبت ({targetDefects.length} ملاحظة)</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>نسخ البرومبت الجاهز ({targetDefects.length} ملاحظة)</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowPromptPreview((v) => !v)}
                className="px-3 py-2.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#131C24] text-xs font-medium text-[#334155] dark:text-[#CBD5E1] hover:border-[#0F5C4D]"
              >
                {showPromptPreview ? 'إخفاء نص البرومبت' : 'معاينة نص البرومبت'}
              </button>
            </div>

            {showPromptPreview && (
              <textarea
                readOnly
                rows={7}
                value={generatedPrompt}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full p-3 rounded-lg border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#131C24] text-xs font-mono leading-relaxed text-[#334155] dark:text-[#CBD5E1] focus:outline-none"
              />
            )}
          </div>

          {/* Step 2: Paste AI Response */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="ai-paste-response"
                className="flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-[#F1F5F9]"
              >
                <span className="w-6 h-6 rounded-md bg-[#0F5C4D] text-white text-xs font-bold flex items-center justify-center">
                  2
                </span>
                <span>الصق رد الذكاء هنا</span>
              </label>
              {pastedResponse && (
                <button
                  type="button"
                  onClick={() => {
                    setPastedResponse('');
                    setAppliedDefectIds(new Set());
                  }}
                  className="text-xs font-medium text-[#64748B] hover:text-[#DC2626]"
                >
                  مسح النص
                </button>
              )}
            </div>

            <textarea
              id="ai-paste-response"
              rows={7}
              value={pastedResponse}
              onChange={(e) => {
                setPastedResponse(e.target.value);
                setAppliedDefectIds(new Set());
              }}
              placeholder={`الصق رد ChatGPT أو Gemini هنا...\nمثال:\nالملاحظة 1\nالعنوان: ...\nالمكوّن: ...\nالقسم: تشطيبات\nنوع الإجراء: لازم\nنوع الملاحظة: عيب\nالوصف: ...\nالتوصية: ...\nالمرجع: SBC 1101`}
              className="w-full px-3.5 py-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B1117] text-xs leading-relaxed text-[#0F172A] dark:text-[#F1F5F9] focus:outline-none focus:border-[#0F5C4D]"
            />
          </div>

          {/* Step 3: Live Diff Preview before Apply */}
          {parseResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-md bg-[#0F5C4D] text-white text-xs font-bold flex items-center justify-center">
                    3
                  </span>
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                    معاينة التعديلات قبل التطبيق ({parseResult.proposals.length} من {targetDefects.length})
                  </h3>
                </div>
                <span className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                  الملاحظات المعبّأة لا تُعتمد تلقائياً — راجعها ثم اعتمدها بنفسك
                </span>
              </div>

              {parseResult.missingNoteNumbers.length > 0 && (
                <div className="p-3 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] dark:bg-[#291F09] text-xs text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    لم يرد في النص الملصق بيانات للملاحظات رقم:{' '}
                    <strong className="font-mono">
                      {parseResult.missingNoteNumbers.join('، ')}
                    </strong>
                  </span>
                </div>
              )}

              {parseResult.proposals.length === 0 ? (
                <div className="p-5 rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#334155] text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
                  لم يتم التعرّف على حقول صالحة في النص الملصق. تأكد أن الرد يحتوي على أرقام الملاحظات (مثل «الملاحظة 1») وأسماء الحقول (العنوان، الوصف، التوصية...).
                </div>
              ) : (
                <div className="space-y-3">
                  {parseResult.proposals.map((proposal) => {
                    const isApplied = appliedDefectIds.has(proposal.defect.id);
                    const isBusy = applyingId === proposal.defect.id || applyingAll;
                    const locLabel =
                      proposal.defect.room && proposal.defect.room !== proposal.defect.floor
                        ? `${proposal.defect.floor} › ${proposal.defect.room}`
                        : proposal.defect.floor;

                    return (
                      <div
                        key={proposal.defect.id}
                        className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                          isApplied
                            ? 'border-[#0F5C4D]/40 bg-[#F0FDF4]/60 dark:bg-[#0D281E]/40'
                            : 'border-[#E2E8F0] dark:border-[#243240] bg-white dark:bg-[#0B1117]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#F1F4F6] dark:border-[#1E293B]">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-2 py-0.5 rounded bg-[#0F172A] dark:bg-[#1E293B] text-white text-[11px] font-mono font-bold shrink-0">
                              الملاحظة {proposal.noteNumber}
                            </span>
                            <span className="text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] truncate">
                              {locLabel}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {isApplied ? (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F5C4D] dark:text-[#34D399]">
                                <Check className="w-3.5 h-3.5" />
                                تم التطبيق
                              </span>
                            ) : proposal.hasAnyChange ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleApplyOne(proposal)}
                                className="px-3 py-1.5 rounded-lg bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-semibold disabled:opacity-50"
                              >
                                {applyingId === proposal.defect.id ? 'جاري التطبيق...' : 'تطبيق على هذه الملاحظة'}
                              </button>
                            ) : (
                              <span className="text-xs text-[#64748B]">لا توجد تغييرات جديدة</span>
                            )}
                          </div>
                        </div>

                        {/* Unmatched fields alert */}
                        {proposal.unmatchedFields.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-[#FFFBEB] dark:bg-[#291F09] border border-[#F59E0B]/35 space-y-1">
                            {proposal.unmatchedFields.map((uf, uIdx) => (
                              <div
                                key={`${uf.field}-${uIdx}`}
                                className="text-[11px] text-[#92400E] dark:text-[#FCD34D] flex items-start gap-1.5"
                              >
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>
                                  <strong>{uf.label}</strong> («{uf.rawValue}»): {uf.reason}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Old -> New diffs */}
                        {proposal.diffs.length > 0 && (
                          <div className="space-y-1.5">
                            {proposal.diffs.map((diff) => (
                              <div
                                key={diff.field}
                                className="grid grid-cols-1 md:grid-cols-[100px_1fr_20px_1fr] items-start gap-2 text-xs p-2 rounded-lg bg-[#F8F9FA] dark:bg-[#131C24]"
                              >
                                <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                                  {diff.label}
                                </span>
                                <div className="text-[#64748B] dark:text-[#94A3B8] line-through decoration-[#94A3B8]/60 break-words">
                                  {diff.oldValue || '— فارغ —'}
                                </div>
                                <ArrowLeft className="w-3.5 h-3.5 text-[#0F5C4D] dark:text-[#34D399] hidden md:block mt-0.5 mx-auto" />
                                <div className="font-medium text-[#0F172A] dark:text-[#F1F5F9] break-words">
                                  {diff.newValue || '— فارغ —'}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[#E2E8F0] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            {canUndo && (
              <button
                type="button"
                disabled={undoing || applyingAll}
                onClick={handleUndo}
                className="px-3.5 py-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#131C24] text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] hover:border-[#DC2626] hover:text-[#DC2626] flex items-center gap-1.5 disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{undoing ? 'جاري التراجع...' : 'تراجع عن آخر تطبيق'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#131C24] text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]"
            >
              إغلاق
            </button>
            <button
              type="button"
              disabled={applyingAll || applicableProposals.length === 0}
              onClick={handleApplyAll}
              className="px-4 py-2 rounded-lg bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
            >
              <Check className="w-4 h-4" />
              <span>
                {applyingAll
                  ? 'جاري التطبيق...'
                  : `تطبيق الكل (${applicableProposals.length})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
