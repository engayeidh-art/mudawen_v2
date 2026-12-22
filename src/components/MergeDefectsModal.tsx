import React, { useMemo, useState } from 'react';
import { Check, CheckCircle2, Merge, Trash2, X, ZoomIn } from 'lucide-react';
import {
  ActionType,
  DefectItem,
  DefectPhoto,
  FindingType,
  SectionName,
} from '../types/mudawwin';
import {
  ACTION_TYPES,
  ACTION_TYPE_META,
  FINDING_TYPES,
  SECTIONS,
  actionTypeToLegacySeverity,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
} from '../data/notesLibraryV5';
import { getDefectPhotos, MAX_DEFECT_PHOTOS } from '../lib/mudawwinService';
import { AnnotatedImage } from './AnnotatedImage';
import { LightboxPhotoItem } from './PhotoLightboxModal';

interface MergeDefectsModalProps {
  items: DefectItem[];
  workspaceId: string;
  reportId: string;
  onZoomPhoto: (photos: LightboxPhotoItem[], initialIndex: number) => void;
  onConfirmMerge: (payload: {
    primaryId: string;
    finalFields: Partial<DefectItem>;
    combinedPhotos: DefectPhoto[];
  }) => Promise<void>;
  onCancel: () => void;
}

const ORDINAL_LABELS = [
  'الملاحظة الأولى',
  'الملاحظة الثانية',
  'الملاحظة الثالثة',
  'الملاحظة الرابعة',
  'الملاحظة الخامسة',
];

function getOrdinalLabel(idx: number): string {
  return ORDINAL_LABELS[idx] || `الملاحظة رقم ${idx + 1}`;
}

export const MergeDefectsModal: React.FC<MergeDefectsModalProps> = ({
  items,
  workspaceId,
  reportId,
  onZoomPhoto,
  onConfirmMerge,
  onCancel,
}) => {
  // The note the inspector picks as the main one: its id is kept and only its data
  // (title, location, classification, description, recommendation) goes into the final note.
  const [mainId, setMainId] = useState<string>(items[0]?.id || '');
  const primary = items.find((i) => i.id === mainId) || items[0];

  const initialCombinedPhotos = useMemo(() => {
    const seen = new Set<string>();
    const combined: DefectPhoto[] = [];
    // Main note's photos first, then the other notes' photos.
    const ordered = primary ? [primary, ...items.filter((i) => i.id !== primary.id)] : items;
    for (const item of ordered) {
      for (const ph of getDefectPhotos(item)) {
        const key = ph.id || ph.url;
        if (key && !seen.has(key) && combined.length < MAX_DEFECT_PHOTOS) {
          seen.add(key);
          combined.push(ph);
        }
      }
    }
    return combined;
  }, [items, primary]);

  // All distinct photos of the notes being merged, to warn when they pass the per-note limit
  const totalUniquePhotos = useMemo(() => {
    const keys = new Set<string>();
    for (const item of items) for (const ph of getDefectPhotos(item)) keys.add(ph.id || ph.url);
    return keys.size;
  }, [items]);

  const [title, setTitle] = useState(primary?.title || '');
  const [floor, setFloor] = useState(primary?.floor || '');
  const [room, setRoom] = useState(primary?.room || '');
  const [component, setComponent] = useState(primary?.component || '');
  const [section, setSection] = useState<SectionName>(() =>
    primary ? getDefectSection(primary) : SECTIONS[0]
  );
  const [actionType, setActionType] = useState<ActionType>(() =>
    primary ? getDefectActionType(primary) : 'لازم'
  );
  const [findingType, setFindingType] = useState<FindingType>(() =>
    primary ? getDefectFindingType(primary) : 'عيب'
  );
  const [sbcCode, setSbcCode] = useState(primary?.sbcCode || '');
  const [description, setDescription] = useState(primary?.description || '');
  const [recommendation, setRecommendation] = useState(primary?.recommendation || '');
  const [finalPhotos, setFinalPhotos] = useState<DefectPhoto[]>(initialCombinedPhotos);
  const [submitting, setSubmitting] = useState(false);

  const applySourceToFinal = (src: DefectItem) => {
    setTitle(src.title || '');
    setFloor(src.floor || '');
    setRoom(src.room || '');
    setComponent(src.component || '');
    setSection(getDefectSection(src));
    setActionType(getDefectActionType(src));
    setFindingType(getDefectFindingType(src));
    setSbcCode(src.sbcCode || '');
    setDescription(src.description || '');
    setRecommendation(src.recommendation || '');
  };

  const handlePickMain = (src: DefectItem) => {
    if (src.id === mainId) return;
    setMainId(src.id);
    applySourceToFinal(src);
    // Put the main note's photos first so its photo stays the primary one.
    const srcKeys = new Set(getDefectPhotos(src).map((p) => p.id || p.url));
    setFinalPhotos((prev) => [
      ...prev.filter((p) => srcKeys.has(p.id || p.url)),
      ...prev.filter((p) => !srcKeys.has(p.id || p.url)),
    ]);
  };

  const handleConfirm = async () => {
    if (!primary || submitting) return;
    setSubmitting(true);
    try {
      const firstPhoto = finalPhotos[0];
      await onConfirmMerge({
        primaryId: primary.id,
        combinedPhotos: finalPhotos,
        finalFields: {
          title: title.trim() || primary.title,
          floor: floor.trim() || primary.floor,
          room: room.trim() || primary.room,
          component: component.trim(),
          section,
          category: section,
          actionType,
          severity: actionTypeToLegacySeverity(actionType),
          findingType,
          sbcCode: sbcCode.trim(),
          description: description.trim(),
          recommendation: recommendation.trim(),
          photos: finalPhotos,
          photoId: firstPhoto?.id || '',
          photoUrl: firstPhoto?.url || '',
          photoStoragePath: firstPhoto?.storagePath || '',
          photoSyncState: firstPhoto?.syncState || 'synced',
        },
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (items.length < 2) return null;

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[70] bg-[#0F172A]/70 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-4xl max-h-[92vh] bg-[#F8F9FA] border border-[#E2E8F0] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0F5C4D]/10 text-[#0F5C4D] flex items-center justify-center shrink-0">
              <Merge className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-display font-bold text-[#0F172A] truncate">
                معاينة واعتماد دمج {items.length} ملاحظات
              </h2>
              <p className="text-[11px] text-[#64748B]">
                اختر الملاحظة الرئيسية لتُعتمد بياناتها، وتُضم صور الملاحظات الأخرى إليها.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#64748B] hover:bg-[#F1F4F6] shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Sequential Body: Note 1 -> Note 2 -> ... -> Final Merged Note */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Source Notes (1, 2, ...) with ALL their data & photos */}
          {items.map((item, idx) => {
            const itemPhotos = getDefectPhotos(item);
            const itemSection = getDefectSection(item);
            const itemAction = getDefectActionType(item);
            const itemFinding = getDefectFindingType(item);
            const actionMeta = ACTION_TYPE_META[itemAction];
            return (
              <section
                key={item.id}
                className={`bg-white border rounded-2xl p-4 space-y-3 shadow-xs ${
                  item.id === primary?.id ? 'border-[#0F5C4D] ring-1 ring-[#0F5C4D]' : 'border-[#E2E8F0]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#F1F4F6]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-1 rounded-lg bg-[#0F172A] text-white text-xs font-bold">
                      {getOrdinalLabel(idx)}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${actionMeta.bgClass} ${actionMeta.borderClass} ${actionMeta.textClass}`}
                    >
                      {itemAction}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-[#F1F4F6] text-[#334155] text-[11px] font-semibold">
                      {itemSection}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] text-[11px]">
                      {itemFinding}
                    </span>
                  </div>
                  {item.id === primary?.id ? (
                    <span className="px-2.5 py-1 rounded-lg bg-[#0F5C4D] text-white text-[11px] font-bold flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      <span>الملاحظة الرئيسية</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handlePickMain(item)}
                      className="px-2.5 py-1 rounded-lg border border-[#0F5C4D]/35 text-[#0F5C4D] hover:bg-[#ECFDF5] text-[11px] font-semibold transition-colors"
                    >
                      اعتمادها ملاحظة رئيسية
                    </button>
                  )}
                </div>

                {/* Location & Reference */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
                  <span>
                    <strong className="text-[#0F172A]">الموقع:</strong> {item.floor || '—'} ›{' '}
                    {item.room || '—'}
                    {item.component ? ` › ${item.component}` : ''}
                  </span>
                  {item.sbcCode && (
                    <span className="font-mono text-[11px] text-[#0F5C4D]">
                      المرجع: {item.sbcCode}
                    </span>
                  )}
                </div>

                {/* Title, Description, Recommendation */}
                <div className="space-y-2 text-xs">
                  <div>
                    <div className="text-[11px] font-semibold text-[#64748B]">العنوان</div>
                    <div className="font-bold text-sm text-[#0F172A] mt-0.5">
                      {item.title || 'بدون عنوان'}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <div className="text-[11px] font-semibold text-[#64748B] mb-1">الوصف</div>
                      <p className="text-[#334155] whitespace-pre-wrap leading-relaxed">
                        {item.description || '— لا يوجد وصف —'}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <div className="text-[11px] font-semibold text-[#64748B] mb-1">التوصية</div>
                      <p className="text-[#334155] whitespace-pre-wrap leading-relaxed">
                        {item.recommendation || '— لا توجد توصية —'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* All Photos of this Note */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#64748B]">
                    الصور ({itemPhotos.length})
                  </div>
                  {itemPhotos.length === 0 ? (
                    <div className="text-[11px] text-[#94A3B8]">لا توجد صور في هذه الملاحظة</div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {itemPhotos.map((ph, pIdx) => (
                        <button
                          key={`${item.id}-${ph.id}-${pIdx}`}
                          type="button"
                          onClick={() =>
                            onZoomPhoto(
                              itemPhotos.map((p, i) => ({
                                id: p.id,
                                url: p.url,
                                annotations: i === 0 ? item.annotations : undefined,
                                alt: `${item.title} — صورة ${i + 1}`,
                                caption: `${getOrdinalLabel(idx)}: ${item.title} (${i + 1})`,
                              })),
                              pIdx
                            )
                          }
                          className="group relative w-20 h-20 rounded-xl overflow-hidden border border-[#CBD5E1] bg-[#F1F4F6] shrink-0"
                          title="اضغط للتكبير"
                        >
                          <AnnotatedImage
                            photoId={ph.id}
                            photoUrl={ph.url}
                            annotations={pIdx === 0 ? item.annotations : undefined}
                            alt={`${item.title} — صورة ${pIdx + 1}`}
                            workspaceId={workspaceId}
                            reportId={reportId}
                            className="w-full h-full"
                          />
                          <span className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                            <ZoomIn className="w-4 h-4 text-white opacity-0 group-hover:opacity-100" />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            );
          })}

          {/* FINAL MERGED NOTE PREVIEW (Editable before Approval) */}
          <section className="bg-white border-2 border-[#0F5C4D] rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#0F5C4D]/15">
              <div className="flex items-center gap-2">
                <span className="px-3 py-1 rounded-lg bg-[#0F5C4D] text-white text-xs font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>الملاحظة النهائية بعد الدمج</span>
                </span>
                <span className="text-[11px] text-[#0F5C4D] font-medium">
                  يمكنك تعديل أي حقل أو حذف أي صورة قبل الاعتماد
                </span>
              </div>
            </div>

            {/* Editable Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">الدور</label>
                <input
                  type="text"
                  value={floor}
                  onChange={(e) => setFloor(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">الغرفة / الفراغ</label>
                <input
                  type="text"
                  value={room}
                  onChange={(e) => setRoom(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">العنصر</label>
                <input
                  type="text"
                  value={component}
                  onChange={(e) => setComponent(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">القسم</label>
                <select
                  value={section}
                  onChange={(e) => setSection(e.target.value as SectionName)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                >
                  {SECTIONS.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">نوع الإجراء</label>
                <select
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value as ActionType)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                >
                  {ACTION_TYPES.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">نوع الملاحظة</label>
                <select
                  value={findingType}
                  onChange={(e) => setFindingType(e.target.value as FindingType)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                >
                  {FINDING_TYPES.map((ft) => (
                    <option key={ft} value={ft}>{ft}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">المرجع / الكود</label>
                <input
                  type="text"
                  value={sbcCode}
                  onChange={(e) => setSbcCode(e.target.value)}
                  placeholder="اختياري"
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-mono"
                />
              </div>
            </div>

            <div className="space-y-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  العنوان النهائي
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                    الوصف النهائي
                  </label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs leading-relaxed"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                    التوصية النهائية
                  </label>
                  <textarea
                    rows={3}
                    value={recommendation}
                    onChange={(e) => setRecommendation(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs leading-relaxed"
                  />
                </div>
              </div>
            </div>

            {/* Combined Final Photos */}
            <div className="space-y-2">
              {totalUniquePhotos > MAX_DEFECT_PHOTOS && (
                <div className="px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/40 text-[11px] font-semibold text-[#DC2626]">
                  مجموع صور الملاحظات {totalUniquePhotos} صورة، والملاحظة الواحدة تاخذ {MAX_DEFECT_PHOTOS} بس.
                  الصور الزايدة ({totalUniquePhotos - MAX_DEFECT_PHOTOS}) بتنحذف مع الدمج، قسّم الدمج على ملاحظتين.
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#0F172A]">
                  الصور المدمجة في الملاحظة النهائية ({finalPhotos.length})
                </span>
                {finalPhotos.length < initialCombinedPhotos.length && (
                  <button
                    type="button"
                    onClick={() => setFinalPhotos(initialCombinedPhotos)}
                    className="text-[11px] font-semibold text-[#0F5C4D] hover:underline"
                  >
                    استعادة جميع الصور ({initialCombinedPhotos.length})
                  </button>
                )}
              </div>
              {finalPhotos.length === 0 ? (
                <div className="text-xs text-[#94A3B8] p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  لا توجد صور محددة في الملاحظة النهائية
                </div>
              ) : (
                <div className="flex flex-wrap gap-2.5">
                  {finalPhotos.map((ph, idx) => (
                    <div
                      key={`final-${ph.id}-${idx}`}
                      className="relative w-24 h-24 rounded-xl overflow-hidden border-2 border-[#0F5C4D]/35 bg-[#F1F4F6] shrink-0"
                    >
                      <AnnotatedImage
                        photoId={ph.id}
                        photoUrl={ph.url}
                        alt={`صورة مدمجة ${idx + 1}`}
                        workspaceId={workspaceId}
                        reportId={reportId}
                        onClick={() =>
                          onZoomPhoto(
                            finalPhotos.map((p, i) => ({
                              id: p.id,
                              url: p.url,
                              alt: `${title || 'الملاحظة النهائية'} — صورة ${i + 1}`,
                              caption: `الملاحظة النهائية: ${title || 'بدون عنوان'} (${i + 1})`,
                            })),
                            idx
                          )
                        }
                        className="w-full h-full cursor-zoom-in"
                      />
                      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px] font-mono">
                        {idx === 0 ? 'رئيسية' : `#${idx + 1}`}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setFinalPhotos((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="absolute top-1 left-1 w-6 h-6 rounded-full bg-black/75 hover:bg-[#DC2626] text-white flex items-center justify-center transition-colors"
                        title="استبعاد هذه الصورة من الدمج"
                        aria-label="حذف الصورة من الدمج"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Sticky Footer Actions */}
        <div className="px-5 py-3.5 bg-white border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-[#475569]">
            سيتم دمج <strong className="text-[#0F172A]">{items.length} ملاحظات</strong> في ملاحظة
            واحدة تضم <strong className="text-[#0F5C4D]">{finalPhotos.length} صورة</strong>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onCancel}
              className="px-4 py-2.5 rounded-xl border border-[#CBD5E1] text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-50"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirm}
              className="px-5 py-2.5 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>{submitting ? 'جاري اعتماد الدمج...' : 'اعتماد الدمج'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
