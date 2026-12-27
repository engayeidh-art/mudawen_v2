import { sectionLabel } from '../data/notesLibraryV5';
import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Loader2,
  Plus,
} from 'lucide-react';
import {
  ActionType,
  DefectItem,
  FollowUpDefectRecord,
  FollowUpItemStatus,
  FollowUpVisit,
  InspectionReport,
} from '../types/mudawwin';
import { getFollowUpStatusLabel } from '../data/sbcCatalog';
import {
  ACTION_TYPE_META,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
} from '../data/notesLibraryV5';
import { getDefectPhotos, makeId, updateDefectItem, updateReportFields } from '../lib/mudawwinService';
import { saveAndUploadPhoto } from '../lib/photoVault';
import { AnnotatedImage } from './AnnotatedImage';
import { defectLocationLabel } from '../lib/defectLocations';

interface FollowUpVisitsPanelProps {
  workspaceId: string;
  report: InspectionReport;
  defects: DefectItem[];
  onOpenFollowUpPdf: (visit: FollowUpVisit) => void;
  onToast: (msg: string) => void;
}

const MAX_FOLLOWUP_VISITS = 3;
const QUICK_REASONS = [
  'لم يبدأ المقاول',
  'بانتظار مواد',
  'بانتظار فني مختص',
  'تم جزئياً',
  'تعذّر الوصول',
] as const;

export const FollowUpVisitsPanel: React.FC<FollowUpVisitsPanelProps> = ({
  workspaceId,
  report,
  defects,
  onOpenFollowUpPdf,
  onToast,
}) => {
  const visits = useMemo<FollowUpVisit[]>(
    () => (Array.isArray(report.followUpVisits) ? report.followUpVisits : []),
    [report.followUpVisits]
  );

  const [selectedVisitId, setSelectedVisitId] = useState<string>(() => visits[visits.length - 1]?.id || '');
  const [saving, setSaving] = useState(false);
  const [uploadingForDefectId, setUploadingForDefectId] = useState<string | null>(null);
  const afterFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadDefectRef = useRef<DefectItem | null>(null);

  const activeVisit = useMemo(
    () => visits.find((v) => v.id === selectedVisitId) || visits[visits.length - 1] || null,
    [visits, selectedVisitId]
  );

  const persistVisits = async (nextVisits: FollowUpVisit[], latestDate?: string) => {
    setSaving(true);
    try {
      await updateReportFields(workspaceId, report.id, {
        followUpVisits: nextVisits,
        ...(latestDate ? { followUpDate: latestDate } : {}),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleStartNewVisit = async () => {
    if (visits.length >= MAX_FOLLOWUP_VISITS) {
      onToast(`الحد الأقصى هو ${MAX_FOLLOWUP_VISITS} زيارات متابعة لكل تقرير`);
      return;
    }
    const nextNum = (visits.length + 1) as 1 | 2 | 3;
    const prevVisit = visits[visits.length - 1];
    const records: Record<string, FollowUpDefectRecord> = {};

    for (const d of defects) {
      const prevRec = prevVisit?.records?.[d.id];
      if (prevRec) {
        records[d.id] = { ...prevRec };
      } else {
        const mappedStatus: FollowUpItemStatus =
          d.resolutionStatus === 'resolved'
            ? 'done'
            : d.resolutionStatus === 'partial'
              ? 'partial'
              : 'not_done';
        records[d.id] = {
          status: mappedStatus,
          note: '',
          afterPhotoId: d.afterPhotoId || '',
          afterPhotoUrl: d.afterPhotoUrl || '',
          afterPhotoStoragePath: d.afterPhotoStoragePath || '',
          afterPhotoSyncState: d.afterPhotoSyncState || 'synced',
        };
      }
    }

    const today = new Date().toISOString().slice(0, 10);
    const newVisit: FollowUpVisit = {
      id: makeId('fuv'),
      visitNumber: nextNum,
      date: today,
      summaryNote: '',
      records,
      createdAt: new Date().toISOString(),
    };

    const nextVisits = [...visits, newVisit];
    await persistVisits(nextVisits, today);
    setSelectedVisitId(newVisit.id);
    onToast(`تم إنشاء زيارة المتابعة رقم ${nextNum} بنجاح`);
  };

  const handleUpdateActiveVisit = async (updater: (visit: FollowUpVisit) => FollowUpVisit) => {
    if (!activeVisit) return;
    const nextVisits = visits.map((v) => (v.id === activeVisit.id ? updater(v) : v));
    await persistVisits(nextVisits);
  };

  const handleSetDefectStatus = async (defect: DefectItem, status: FollowUpItemStatus) => {
    if (!activeVisit) return;
    const existing = activeVisit.records?.[defect.id] || { status: 'not_done' as FollowUpItemStatus };
    await handleUpdateActiveVisit((v) => ({
      ...v,
      records: {
        ...v.records,
        [defect.id]: {
          ...existing,
          status,
          reason: status === 'done' ? '' : existing.reason || '',
          reviewed: true,
          updatedAt: new Date().toISOString(),
        },
      },
    }));

    // Also mirror latest status to defect.resolutionStatus for summary counts
    const resStatus = status === 'done' ? 'resolved' : status === 'partial' ? 'partial' : 'open';
    updateDefectItem(workspaceId, report.id, defect.id, { resolutionStatus: resStatus }).catch(() => {});
  };

  const handleSetDefectReason = async (defect: DefectItem, reason: string) => {
    if (!activeVisit) return;
    const existing = activeVisit.records?.[defect.id] || { status: 'not_done' as FollowUpItemStatus };
    const nextStatus: FollowUpItemStatus = reason === 'تم جزئياً' ? 'partial' : existing.status === 'done' ? 'not_done' : existing.status;
    await handleUpdateActiveVisit((v) => ({
      ...v,
      records: {
        ...v.records,
        [defect.id]: {
          ...existing,
          status: nextStatus,
          reason,
          reviewed: true,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
    const resStatus = nextStatus === 'partial' ? 'partial' : 'open';
    updateDefectItem(workspaceId, report.id, defect.id, { resolutionStatus: resStatus }).catch(() => {});
  };

  const handleSetDefectNote = async (defectId: string, note: string) => {
    if (!activeVisit) return;
    const existing = activeVisit.records?.[defectId] || { status: 'not_done' as FollowUpItemStatus };
    await handleUpdateActiveVisit((v) => ({
      ...v,
      records: {
        ...v.records,
        [defectId]: {
          ...existing,
          note,
          reviewed: true,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
  };

  const handleUploadAfterPhoto = async (defect: DefectItem, file: File) => {
    if (!activeVisit) return;
    setUploadingForDefectId(defect.id);
    try {
      const res = await saveAndUploadPhoto(workspaceId, report.id, file, undefined, {
        defectId: defect.id,
        slot: 'after',
      });
      const existing = activeVisit.records?.[defect.id] || { status: 'not_done' as FollowUpItemStatus };
      await handleUpdateActiveVisit((v) => ({
        ...v,
        records: {
          ...v.records,
          [defect.id]: {
            ...existing,
            afterPhotoId: res.photoId,
            afterPhotoUrl: res.downloadUrl,
            afterPhotoStoragePath: res.storagePath,
            afterPhotoSyncState: res.syncState,
            updatedAt: new Date().toISOString(),
          },
        },
      }));
      await updateDefectItem(workspaceId, report.id, defect.id, {
        afterPhotoId: res.photoId,
        afterPhotoUrl: res.downloadUrl,
        afterPhotoStoragePath: res.storagePath,
        afterPhotoSyncState: res.syncState,
      });
      onToast('تم إرفاق صورة بعد المتابعة بنجاح');
    } catch {
      onToast('تعذر رفع صورة بعد المتابعة');
    } finally {
      setUploadingForDefectId(null);
    }
  };

  const stats = useMemo(() => {
    const empty = {
      total: defects.length,
      done: 0,
      partial: 0,
      notDone: defects.length,
      percent: 0,
      byAction: {
        طارئ: { total: 0, done: 0, percent: 0 },
        لازم: { total: 0, done: 0, percent: 0 },
        تكميلي: { total: 0, done: 0, percent: 0 },
      } as Record<ActionType, { total: number; done: number; percent: number }>,
    };
    if (!activeVisit) return empty;
    let done = 0;
    let partial = 0;
    for (const d of defects) {
      const act = getDefectActionType(d);
      empty.byAction[act].total += 1;
      const st = activeVisit.records?.[d.id]?.status || 'not_done';
      if (st === 'done') {
        done += 1;
        empty.byAction[act].done += 1;
      } else if (st === 'partial') {
        partial += 1;
      }
    }
    for (const act of ['طارئ', 'لازم', 'تكميلي'] as ActionType[]) {
      const b = empty.byAction[act];
      b.percent = b.total > 0 ? Math.round((b.done / b.total) * 100) : 100;
    }
    return {
      total: defects.length,
      done,
      partial,
      notDone: defects.length - done - partial,
      percent: defects.length > 0 ? Math.round((done / defects.length) * 100) : 100,
      byAction: empty.byAction,
    };
  }, [activeVisit, defects]);

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <input
        ref={afterFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const target = pendingUploadDefectRef.current;
          e.target.value = '';
          if (file && target) {
            handleUploadAfterPhoto(target, file);
          }
        }}
      />

      {/* Header & Visit Tabs */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F5C4D] mb-1">
              <ClipboardCheck className="w-4 h-4" />
              <span>زيارات المتابعة وتقرير المعالجة (حتى {MAX_FOLLOWUP_VISITS} زيارات)</span>
            </div>
            <h2 className="text-lg font-display font-bold text-[#0F172A]">متابعة إصلاح ملاحظات الفحص الأول</h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              حدّد حالة كل ملاحظة وأرفق صورة «بعد المتابعة» لتوليد تقرير متابعة PDF مستقل بنسبة الإنجاز وقائمة الإصلاحات المتبقية.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {visits.length < MAX_FOLLOWUP_VISITS && (
              <button
                type="button"
                disabled={saving}
                onClick={handleStartNewVisit}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#0F5C4D] text-[#0F5C4D] bg-white hover:bg-[#ECFDF5] text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>بدء زيارة متابعة جديدة ({visits.length}/{MAX_FOLLOWUP_VISITS})</span>
              </button>
            )}
            {activeVisit && (
              <button
                type="button"
                onClick={() => onOpenFollowUpPdf(activeVisit)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5C4D] text-white hover:bg-[#0B463B] text-xs font-semibold"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>معاينة / تحميل تقرير المتابعة (PDF)</span>
              </button>
            )}
          </div>
        </div>

        {/* Visit Switcher Tabs */}
        {visits.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E2E8F0]">
            {visits.map((v) => {
              const active = activeVisit?.id === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedVisitId(v.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-[#F8F9FA] text-[#334155] border-[#E2E8F0] hover:border-[#CBD5E1]'
                  }`}
                >
                  زيارة المتابعة #{v.visitNumber} · <span className="font-mono">{v.date}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!activeVisit ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-12 text-center space-y-3">
          <ClipboardCheck className="w-10 h-10 text-[#0F5C4D]/40 mx-auto" />
          <h3 className="text-base font-display font-bold text-[#0F172A]">لا توجد زيارات متابعة مسجّلة بعد</h3>
          <p className="text-xs text-[#64748B] max-w-md mx-auto leading-relaxed">
            ابدأ زيارة المتابعة الأولى لتحميل جميع ملاحظات الفحص الأول تلقائياً وتقييم حالة كل ملاحظة مع إرفاق صور بعد المعالجة.
          </p>
          <button
            type="button"
            onClick={handleStartNewVisit}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold hover:bg-[#0B463B]"
          >
            <Plus className="w-4 h-4" />
            <span>بدء زيارة المتابعة الأولى</span>
          </button>
        </div>
      ) : (
        <>
          {/* Visit Metadata + Live Completion Stats */}
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                  تاريخ زيارة المتابعة #{activeVisit.visitNumber}
                </label>
                <input
                  type="date"
                  dir="ltr"
                  value={activeVisit.date}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    handleUpdateActiveVisit((v) => ({ ...v, date: nextDate }));
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left focus:outline-none focus:border-[#0F5C4D]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                  ملخص زيارة المتابعة (يظهر في تقرير المتابعة)
                </label>
                <input
                  type="text"
                  value={activeVisit.summaryNote || ''}
                  onChange={(e) => {
                    const note = e.target.value;
                    handleUpdateActiveVisit((v) => ({ ...v, summaryNote: note }));
                  }}
                  placeholder="مثال: تمت معاينة الأعمال المنفذة وإغلاق أغلب الملاحظات الطارئة واللازمة..."
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:outline-none focus:border-[#0F5C4D]"
                />
              </div>
            </div>

            {/* Completion Percentages Strip */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 border-t border-[#E2E8F0]">
              <div className="p-3 rounded-xl bg-[#F0FDF4] border border-[#16A34A]/30">
                <div className="text-[11px] font-semibold text-[#15803D]">نسبة الإنجاز الكلية</div>
                <div className="text-xl font-mono font-bold text-[#15803D] mt-0.5">{stats.percent}%</div>
                <div className="text-[11px] text-[#475569] font-mono">
                  تمت {stats.done} / {stats.total} · جزئياً {stats.partial}
                </div>
              </div>
              {(['طارئ', 'لازم', 'تكميلي'] as ActionType[]).map((act) => {
                const b = stats.byAction[act];
                const meta = ACTION_TYPE_META[act];
                return (
                  <div key={act} className="p-3 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
                    <div className={`text-[11px] font-bold ${meta.textClass}`}>{act}</div>
                    <div className="text-xl font-mono font-bold text-[#0F172A] mt-0.5">{b.percent}%</div>
                    <div className="text-[11px] text-[#64748B] font-mono">
                      تمت {b.done} من {b.total}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Per-Defect Follow-Up Cards */}
          <div className="space-y-3">
            {defects.map((defect, idx) => {
              const rec = activeVisit.records?.[defect.id] || { status: 'not_done' as FollowUpItemStatus };
              const act = getDefectActionType(defect);
              const actMeta = ACTION_TYPE_META[act];
              const findingType = getDefectFindingType(defect);
              const sec = getDefectSection(defect);
              const beforePhoto = getDefectPhotos(defect)[0];
              const afterPhotoId = rec.afterPhotoId || defect.afterPhotoId;
              const afterPhotoUrl = rec.afterPhotoUrl || defect.afterPhotoUrl;

              return (
                <div
                  key={defect.id}
                  className="bg-white border border-[#E2E8F0] rounded-2xl p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-[#64748B]">#{idx + 1}</span>
                        <span className={`font-bold ${actMeta.textClass}`}>{act}</span>
                        <span className="text-[#94A3B8]">·</span>
                        <span className="font-semibold text-[#334155]">{findingType}</span>
                        <span className="text-[#94A3B8]">·</span>
                        <span className="text-[#475569]">
                          {defectLocationLabel(defect)}
                        </span>
                        <span className="text-[#94A3B8]">·</span>
                        <span className="text-[#64748B]">{sectionLabel(sec)}</span>
                      </div>
                      <h4 className="text-sm font-bold text-[#0F172A] mt-1">{defect.title}</h4>
                    </div>

                    {/* Contextual Status Toggle Buttons */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(['done', 'partial', 'not_done'] as FollowUpItemStatus[]).map((st) => {
                        const active = rec.status === st;
                        const label = getFollowUpStatusLabel(findingType, st);
                        const activeCls =
                          st === 'done'
                            ? 'bg-[#16A34A] text-white border-[#16A34A]'
                            : st === 'partial'
                              ? 'bg-[#D97706] text-white border-[#D97706]'
                              : 'bg-[#DC2626] text-white border-[#DC2626]';
                        return (
                          <button
                            key={st}
                            type="button"
                            onClick={() => handleSetDefectStatus(defect, st)}
                            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                              active
                                ? activeCls
                                : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F8F9FA]'
                            }`}
                          >
                            {st === 'done' && active && <CheckCircle2 className="w-3.5 h-3.5 inline ml-1" />}
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Side-by-Side Before & After Photos + Note */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-[#F1F5F9]">
                    {/* Before Photo */}
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-[#64748B]">قبل المعالجة (الفحص الأول)</div>
                      {beforePhoto ? (
                        <AnnotatedImage
                          photoUrl={beforePhoto.url}
                          photoId={beforePhoto.id}
                          annotations={defect.annotations}
                          alt="قبل المعالجة"
                          workspaceId={workspaceId}
                          reportId={report.id}
                          className="aspect-[4/3] w-full rounded-xl border border-[#E2E8F0]"
                        />
                      ) : (
                        <div className="aspect-[4/3] w-full rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8F9FA] flex items-center justify-center text-[11px] text-[#94A3B8]">
                          لا توجد صورة سابقة
                        </div>
                      )}
                    </div>

                    {/* After Photo */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[#0F5C4D]">بعد المتابعة</span>
                        <button
                          type="button"
                          disabled={uploadingForDefectId === defect.id}
                          onClick={() => {
                            pendingUploadDefectRef.current = defect;
                            afterFileInputRef.current?.click();
                          }}
                          className="text-[#0F5C4D] font-semibold hover:underline flex items-center gap-1"
                        >
                          {uploadingForDefectId === defect.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Camera className="w-3 h-3" />
                          )}
                          <span>{afterPhotoUrl || afterPhotoId ? 'تغيير الصورة' : 'رفع صورة'}</span>
                        </button>
                      </div>
                      {afterPhotoUrl || afterPhotoId ? (
                        <AnnotatedImage
                          photoUrl={afterPhotoUrl}
                          photoId={afterPhotoId}
                          alt="بعد المتابعة"
                          workspaceId={workspaceId}
                          reportId={report.id}
                          className="aspect-[4/3] w-full rounded-xl border border-[#0F5C4D]/35"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            pendingUploadDefectRef.current = defect;
                            afterFileInputRef.current?.click();
                          }}
                          className="aspect-[4/3] w-full rounded-xl border border-dashed border-[#CBD5E1] hover:border-[#0F5C4D] bg-[#F8F9FA] flex flex-col items-center justify-center gap-1.5 text-[#64748B] transition-colors"
                        >
                          <Camera className="w-5 h-5 text-[#0F5C4D]" />
                          <span className="text-[11px] font-medium">إرفاق صورة بعد المتابعة</span>
                        </button>
                      )}
                    </div>

                    {/* Follow-up Reason & Note */}
                    <div className="flex flex-col justify-between space-y-2">
                      {rec.status !== 'done' && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold text-[#DC2626]">
                            سبب عدم الإنجاز{rec.reason ? `: ${rec.reason}` : ''}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {QUICK_REASONS.map((r) => {
                              const activeReason = rec.reason === r;
                              return (
                                <button
                                  key={r}
                                  type="button"
                                  onClick={() => handleSetDefectReason(defect, r)}
                                  className={`px-2 py-0.5 rounded-lg border text-[10.5px] font-semibold transition-colors ${
                                    activeReason
                                      ? 'bg-[#DC2626] text-white border-[#DC2626]'
                                      : 'bg-[#F8F9FA] text-[#475569] border-[#E2E8F0] hover:border-[#DC2626]'
                                  }`}
                                >
                                  {r}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                      {Array.isArray(rec.afterPhotos) && rec.afterPhotos.length > 1 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto">
                          {rec.afterPhotos.slice(1).map((ph, i) => (
                            <AnnotatedImage
                              key={ph.id}
                              photoUrl={ph.url}
                              photoId={ph.id}
                              alt={`صورة بعد إضافية ${i + 2}`}
                              workspaceId={workspaceId}
                              reportId={report.id}
                              className="w-12 h-12 rounded-lg border border-[#0F5C4D]/30 shrink-0"
                            />
                          ))}
                        </div>
                      )}
                      <div className="flex flex-col flex-1 space-y-1">
                        <label className="text-[11px] font-semibold text-[#64748B]">ملاحظة المهندس في المتابعة</label>
                        <textarea
                          rows={3}
                          value={rec.note || ''}
                          onChange={(e) => handleSetDefectNote(defect.id, e.target.value)}
                          placeholder="ملاحظة مختصرة حول جودة التنفيذ أو ما تبقى من إصلاح..."
                          className="flex-1 w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs leading-relaxed focus:outline-none focus:border-[#0F5C4D]"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
