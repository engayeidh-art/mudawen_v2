import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Check, ChevronLeft, ChevronRight, Copy, Download, Loader2, X } from 'lucide-react';
import { PLATFORM_FORMS, PlatformKind } from '../data/platformItems';
import {
  PlatformItemEntry,
  PlatformNote,
  SOUND_VALUES,
  buildPlatformEntries,
  exportPlatformEntryZip,
  isItemDone,
  savePlatformNotePhotos,
  withItemDone,
  withMovedNote,
} from '../lib/platformEntry';
import { buildReportDocument, normalizeInspectionReportMeta, resolveAllDocumentPhotos } from '../lib/reportDocumentBuilder';
import { updateReportFields } from '../lib/mudawwinService';
import { DefectItem, InspectionReport, PlatformEntryState, UserProfile } from '../types/mudawwin';
import { AnnotatedImage } from './AnnotatedImage';

interface PlatformEntryViewProps {
  workspaceId: string;
  profile: UserProfile;
  report: InspectionReport;
  defects: DefectItem[];
  onClose: () => void;
  onToast: (msg: string) => void;
}

const KINDS: PlatformKind[] = ['basic', 'detailed'];

const Field: React.FC<{ label: string; value: string; onCopy: (v: string) => void }> = ({ label, value, onCopy }) => (
  <div className="flex items-start gap-3 py-2.5 border-t border-[#E2E8F0]">
    <div className="w-20 sm:w-28 shrink-0 text-xs text-[#64748B] pt-1.5">{label}</div>
    <div className="flex-1 min-w-0 text-sm text-[#0F172A] leading-relaxed pt-1 whitespace-pre-wrap break-words">{value || '—'}</div>
    {value && (
      <button
        type="button"
        onClick={() => onCopy(value)}
        aria-label={`نسخ ${label}`}
        className="shrink-0 flex items-center gap-1.5 px-3 min-h-9 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#334155] hover:bg-[#F1F4F6]"
      >
        <Copy className="w-3.5 h-3.5" />
        <span>نسخ</span>
      </button>
    )}
  </div>
);

/** «تعبئة المنصة»: the report's notes under the inspection platform's own items, in its order, ready to copy. */
export const PlatformEntryView: React.FC<PlatformEntryViewProps> = ({ workspaceId, profile, report, defects, onClose, onToast }) => {
  const [state, setState] = useState<PlatformEntryState>(report.platformEntry || {});
  const kind: PlatformKind = state.kind || 'basic';
  const form = PLATFORM_FORMS[kind];
  const [itemId, setItemId] = useState('');
  const [onlyNotes, setOnlyNotes] = useState(false);
  const [busy, setBusy] = useState(''); // 'zip' or the note being saved
  const [stage, setStage] = useState('');
  const mainRef = useRef<HTMLDivElement | null>(null);

  const docModel = useMemo(
    () => buildReportDocument(normalizeInspectionReportMeta(report, profile), defects, report.groupingMode || 'room'),
    [report, profile, defects]
  );
  const entries = useMemo(() => buildPlatformEntries(kind, docModel, state), [kind, docModel, state]);
  const current = entries.find((e) => e.item.id === itemId) || entries[0];
  const shown = onlyNotes ? entries.filter((e) => e.notes.length > 0) : entries;
  const doneCount = entries.filter((e) => isItemDone(state, kind, e.item.id)).length;
  const checkCount = entries.reduce((n, e) => n + e.notes.filter((x) => x.check).length, 0);
  const currentDone = isItemDone(state, kind, current.item.id);
  const photoContext = { workspaceId, reportId: report.id, publicVerifyCode: report.verifyCode || undefined };

  const save = (next: PlatformEntryState) => {
    setState(next);
    updateReportFields(workspaceId, report.id, { platformEntry: next }).catch(() =>
      onToast('لم يُحفظ التقدم. تأكد من الاتصال وحاول مرة أخرى.')
    );
  };

  const go = (id: string) => {
    setItemId(id);
    mainRef.current?.scrollTo({ top: 0 });
  };
  const at = shown.findIndex((e) => e.item.id === current.item.id);
  const prev: PlatformItemEntry | undefined = at > 0 ? shown[at - 1] : undefined;
  const next: PlatformItemEntry | undefined = shown[at + 1];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('تم النسخ');
    } catch {
      onToast('تعذر النسخ. حدّد النص وانسخه يدوياً.');
    }
  };

  const savePhotos = async (note: PlatformNote) => {
    if (busy) return;
    setBusy(note.nd.defect.id);
    try {
      const map = await resolveAllDocumentPhotos({ ...docModel, numberedDefects: [note.nd] }, photoContext);
      const saved = await savePlatformNotePhotos(note, map);
      const total = note.nd.allPhotos.length;
      onToast(saved === total ? `تم حفظ ${saved} صورة` : `انحفظ ${saved} من ${total} صورة، والباقي ما انفتح`);
    } catch {
      onToast('تعذر حفظ الصور. حاول مرة أخرى.');
    } finally {
      setBusy('');
    }
  };

  const downloadAll = async () => {
    if (busy) return;
    setBusy('zip');
    try {
      const map = await resolveAllDocumentPhotos(docModel, photoContext, (d, t) => setStage(`الصور ${d}/${t}`));
      setStage('ضغط الملف');
      const missing = await exportPlatformEntryZip(kind, docModel, entries, map);
      onToast(missing ? `الملف جاهز، وناقصه ${missing} صورة ما انفتحت` : 'تم تجهيز ملف البنود والصور');
    } catch {
      onToast('تعذر تجهيز الملف. حاول مرة أخرى.');
    } finally {
      setBusy('');
      setStage('');
    }
  };

  return (
    <div dir="rtl" role="dialog" aria-modal="true" aria-label="تعبئة المنصة" className="fixed inset-0 z-[70] flex flex-col bg-[#F8F9FA] text-[#0F172A]">
      <header className="bg-white border-b border-[#E2E8F0] px-4 sm:px-6 py-3 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[10rem]">
          <h2 className="text-base font-display font-bold">تعبئة المنصة</h2>
          <p className="text-xs text-[#64748B]">
            انتهيت من {doneCount} من {entries.length} بند
            {checkCount > 0 && ` · ${checkCount} ملاحظة راجع بندها`}
          </p>
        </div>
        <div className="order-3 sm:order-none w-full sm:w-auto flex gap-2">
          <div className="flex flex-1 sm:flex-none rounded-xl border border-[#CBD5E1] overflow-hidden">
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={k === kind}
                onClick={() => {
                  setItemId('');
                  save({ ...state, kind: k });
                }}
                className={`flex-1 px-4 min-h-10 text-xs font-semibold whitespace-nowrap ${
                  k === kind ? 'bg-[#0F5C4D] text-white' : 'bg-white text-[#334155] hover:bg-[#F1F4F6]'
                }`}
              >
                {PLATFORM_FORMS[k].name}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={downloadAll}
            disabled={Boolean(busy)}
            className="flex items-center justify-center gap-1.5 px-3 min-h-10 rounded-xl border border-[#0F5C4D] text-[#0F5C4D] text-xs font-semibold whitespace-nowrap disabled:opacity-50"
          >
            {busy === 'zip' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
            <span>{busy === 'zip' ? stage || 'تجهيز' : 'تحميل الكل'}</span>
          </button>
        </div>
        <button type="button" onClick={onClose} aria-label="إغلاق" className="w-10 h-10 flex items-center justify-center rounded-xl hover:bg-[#F1F4F6]">
          <X className="w-5 h-5" />
        </button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        {/* Phones pick the item from a list box; wider screens keep the whole list open */}
        <div className="md:hidden p-3 bg-white border-b border-[#E2E8F0] space-y-2">
          <select
            aria-label="البند"
            value={current.item.id}
            onChange={(e) => go(e.target.value)}
            className="w-full min-h-11 px-3 rounded-xl border border-[#CBD5E1] bg-white text-base text-[#0F172A]"
          >
            {form.tabs.map((t) => (
              <optgroup key={t.id} label={t.name}>
                {(onlyNotes ? entries.filter((e) => e.notes.length || e === current) : entries)
                  .filter((e) => e.tabId === t.id)
                  .map((e) => (
                    <option key={e.item.id} value={e.item.id}>
                      {`${isItemDone(state, kind, e.item.id) ? '✓ ' : ''}${e.item.order}. ${e.item.name}${e.notes.length ? ` (${e.notes.length})` : ''}`}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          <label className="flex items-center gap-2 text-xs text-[#334155] min-h-8">
            <input type="checkbox" checked={onlyNotes} onChange={(e) => setOnlyNotes(e.target.checked)} className="w-4 h-4 accent-[#0F5C4D]" />
            البنود التي عليها ملاحظات فقط
          </label>
        </div>

        <nav aria-label="بنود المنصة" className="hidden md:block w-80 lg:w-96 shrink-0 overflow-y-auto bg-white border-l border-[#E2E8F0] p-3">
          <label className="flex items-center gap-2 px-2 text-xs text-[#334155] min-h-9">
            <input type="checkbox" checked={onlyNotes} onChange={(e) => setOnlyNotes(e.target.checked)} className="w-4 h-4 accent-[#0F5C4D]" />
            البنود التي عليها ملاحظات فقط
          </label>
          {form.tabs.map((t) => {
            const list = shown.filter((e) => e.tabId === t.id);
            if (!list.length) return null;
            return (
              <section key={t.id} className="mt-3">
                <h3 className="px-2 pb-1 text-xs font-bold text-[#0F5C4D]">{t.name}</h3>
                {list.map((e) => {
                  const active = e.item.id === current.item.id;
                  return (
                    <button
                      key={e.item.id}
                      type="button"
                      aria-current={active}
                      onClick={() => go(e.item.id)}
                      className={`w-full flex items-start gap-2 px-2 py-2 rounded-xl text-right text-xs leading-relaxed ${
                        active ? 'bg-[#0F5C4D] text-white' : 'text-[#334155] hover:bg-[#F1F4F6]'
                      }`}
                    >
                      <span className="w-5 shrink-0 tabular-nums">
                        {isItemDone(state, kind, e.item.id) ? <Check className="w-4 h-4" aria-label="تم" /> : e.item.order}
                      </span>
                      <span className="flex-1">{e.item.name}</span>
                      {e.notes.length > 0 && (
                        <span className={`shrink-0 font-bold tabular-nums ${active ? 'text-white' : 'text-[#B45309]'}`}>{e.notes.length}</span>
                      )}
                    </button>
                  );
                })}
              </section>
            );
          })}
        </nav>

        <main ref={mainRef} className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-3xl mx-auto space-y-4">
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-[#64748B]">{current.tabName}</div>
              <h3 className="mt-1 text-base font-display font-bold leading-relaxed">
                {current.item.order}. {current.item.name}
              </h3>
              <div className="mt-1 text-sm text-[#334155]">
                حالة البند: <strong>{current.status}</strong>
              </div>
              {form.photoRequired && !current.notes.some((n) => n.nd.allPhotos.length) && (
                <p className="mt-2 text-xs text-[#B45309]">الفحص التفصيلي يطلب صورة لهذا البند، ولا توجد له صورة في التقرير.</p>
              )}
            </div>

            {current.notes.length === 0 && (
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 sm:p-5">
                <p className="text-sm text-[#334155] pb-3">لا توجد ملاحظة مسجلة على هذا البند. إذا فحصته وهو سليم، فهذه القيم الجاهزة:</p>
                <Field label="الملاحظة" value={SOUND_VALUES.note} onCopy={copy} />
                <Field label="نوع الغرفة" value={SOUND_VALUES.room} onCopy={copy} />
                <Field label="الطابق" value={SOUND_VALUES.floor} onCopy={copy} />
                <Field label="التوصية" value={SOUND_VALUES.action} onCopy={copy} />
                <Field label="يوصى بـ" value={SOUND_VALUES.recommendation} onCopy={copy} />
              </div>
            )}

            {current.notes.map((n, i) => (
              <React.Fragment key={n.nd.defect.id}>
              {n.group !== (current.notes[i - 1]?.group ?? '') && (
                <h4 className="pt-2 text-sm font-display font-bold text-[#0F5C4D]">{n.group || (/بلاط/.test(current.item.name) ? 'غير محدد: أرضيات أو جدران' : 'غيرها')}</h4>
              )}
              <article className="bg-white border border-[#E2E8F0] rounded-2xl p-4 sm:p-5">
                <div className="pb-3">
                  <h4 className="text-sm font-bold">
                    {n.nd.defectNumber}. {n.nd.defect.title}
                  </h4>
                  <p className="text-xs text-[#64748B] mt-0.5">{n.places}</p>
                </div>
                <Field label="الملاحظة" value={n.note} onCopy={copy} />
                <Field label="نوع الغرفة" value={n.room} onCopy={copy} />
                <Field label="الطابق" value={n.floor} onCopy={copy} />
                <Field label="التوصية" value={n.action} onCopy={copy} />
                <Field label="يوصى بـ" value={n.recommendation} onCopy={copy} />

                <div className="py-3 border-t border-[#E2E8F0]">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[#64748B]">{n.nd.allPhotos.length ? `الصور (${n.nd.allPhotos.length})` : 'لا توجد صور'}</span>
                    {n.nd.allPhotos.length > 0 && (
                      <button
                        type="button"
                        onClick={() => savePhotos(n)}
                        disabled={Boolean(busy)}
                        className="flex items-center gap-1.5 px-3 min-h-9 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#334155] hover:bg-[#F1F4F6] disabled:opacity-50"
                      >
                        {busy === n.nd.defect.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                        <span>حفظ الصور</span>
                      </button>
                    )}
                  </div>
                  {n.nd.allPhotos.length > 0 && (
                    <div className="mt-2 grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {n.nd.allPhotos.map((ph) => (
                        <div key={ph.id} className="aspect-square rounded-xl overflow-hidden bg-[#F1F4F6]">
                          <AnnotatedImage
                            photoUrl={ph.url}
                            photoId={ph.id}
                            annotations={ph.annotations}
                            alt={`صورة ${ph.code}`}
                            className="w-full h-full"
                            {...photoContext}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <label className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E2E8F0] text-xs text-[#64748B]">
                  <span className={n.check ? 'font-semibold text-[#B45309]' : ''}>{n.check ? 'راجع البند، غير مؤكد:' : 'انقل لبند ثاني:'}</span>
                  <select
                    value={current.item.id}
                    onChange={(e) => {
                      save(withMovedNote(state, kind, n.nd.defect.id, e.target.value));
                      setItemId(current.item.id);
                      onToast('انتقلت الملاحظة للبند الثاني');
                    }}
                    className="flex-1 min-w-[12rem] min-h-10 px-2 rounded-xl border border-[#CBD5E1] bg-white text-base sm:text-xs text-[#0F172A]"
                  >
                    {form.tabs.map((t) => (
                      <optgroup key={t.id} label={t.name}>
                        {t.items.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.order}. {i.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  {n.check && (
                    <button
                      type="button"
                      onClick={() => save(withMovedNote(state, kind, n.nd.defect.id, current.item.id))}
                      className="px-3 min-h-10 rounded-xl border border-[#CBD5E1] bg-white font-medium text-[#334155] hover:bg-[#F1F4F6]"
                    >
                      البند صحيح
                    </button>
                  )}
                </label>
              </article>
              </React.Fragment>
            ))}
          </div>
        </main>
      </div>

      <footer className="bg-white border-t border-[#E2E8F0] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-center gap-2">
        <button
          type="button"
          disabled={!prev}
          onClick={() => prev && go(prev.item.id)}
          className="flex items-center gap-1 px-3 min-h-11 rounded-xl border border-[#CBD5E1] text-sm text-[#334155] disabled:opacity-40"
        >
          <ChevronRight className="w-4 h-4" />
          السابق
        </button>
        <button
          type="button"
          onClick={() => {
            save(withItemDone(state, kind, current.item.id, !currentDone));
            if (!currentDone && next) go(next.item.id);
          }}
          className={`flex items-center gap-1.5 px-5 min-h-11 rounded-xl text-sm font-semibold ${
            currentDone ? 'border border-[#0F5C4D] text-[#0F5C4D]' : 'bg-[#0F5C4D] text-white'
          }`}
        >
          <Check className="w-4 h-4" />
          {currentDone ? 'إلغاء التأشير' : 'تم الإدخال'}
        </button>
        <button
          type="button"
          disabled={!next}
          onClick={() => next && go(next.item.id)}
          className="flex items-center gap-1 px-3 min-h-11 rounded-xl border border-[#CBD5E1] text-sm text-[#334155] disabled:opacity-40"
        >
          التالي
          <ChevronLeft className="w-4 h-4" />
        </button>
      </footer>
    </div>
  );
};
