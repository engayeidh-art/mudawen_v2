import { sectionLabel } from '../../data/notesLibraryV5';
import React, { useMemo, useRef, useState } from 'react';
import { Camera, Check, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  ActionType,
  DefectItem,
  DefectPhoto,
  FindingType,
  InspectionReport,
  NotesLibraryData,
  SectionName,
  SpaceType,
} from '../../types/mudawwin';
import {
  ACTION_TYPES,
  ACTION_TYPE_META,
  FINDING_TYPES,
  SECTIONS,
  componentsForSection,
  actionTypeToLegacySeverity,
  getFieldPickerGroups,
  getFindingsForComponent,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
} from '../../data/notesLibraryV5';
import { useShowAllLibrary } from '../../lib/customization';
import {
  MAX_DEFECT_PHOTOS,
  addDefectToReport,
  deleteDefectItem,
  getDefectPhotos,
  toggleInspectedCleanRoom,
  updateDefectItem,
} from '../../lib/mudawwinService';
import { bindQueuedPhotoToDefect } from '../../lib/photoVault';
import { AnnotatedImage } from '../AnnotatedImage';
import { LightboxPhotoItem, PhotoLightboxModal } from '../PhotoLightboxModal';
import { CapturedFieldPhoto } from './ContinuousCameraView';

interface FieldQuickDefectSheetProps {
  workspaceId: string;
  report: InspectionReport;
  floor: string;
  room: string;
  roomSpaceType: SpaceType;
  notesLibrary: NotesLibraryData;
  initialSection?: SectionName | null;
  initialComponent?: string;
  editingDefect?: DefectItem | null;
  currentDefectCount: number;
  photos: CapturedFieldPhoto[];
  onRemovePhoto: (photoId: string) => void;
  onAddMorePhotos: () => void;
  onSaved: (action: 'camera' | 'room', mode: 'create' | 'edit') => void;
  onDeleted?: (defectId: string) => void;
  onClose: () => void;
}

/**
 * Field-only Create / Edit Note Modal (Mobile):
 * - Completely separated from Desktop (no AI Smart Paste, no dictionary search, no <select> dropdowns).
 * - Title is required; all other fields are optional and controlled via thumb-friendly chips/buttons.
 * - Opens in Edit mode when tapping any saved note, with a Delete button.
 */
export const FieldQuickDefectSheet: React.FC<FieldQuickDefectSheetProps> = ({
  workspaceId,
  report,
  floor,
  room,
  roomSpaceType,
  notesLibrary,
  initialSection = null,
  initialComponent,
  editingDefect = null,
  currentDefectCount,
  photos,
  onRemovePhoto,
  onAddMorePhotos,
  onSaved,
  onDeleted,
  onClose,
}) => {
  const isEditMode = Boolean(editingDefect);
  const titleInputRef = useRef<HTMLInputElement>(null);

  // Room's SpaceType components — or the whole library grouped by space type
  const showAllSpaces = useShowAllLibrary(report);
  const spaceGroups = useMemo(
    () => getFieldPickerGroups(notesLibrary, roomSpaceType, showAllSpaces),
    [notesLibrary, roomSpaceType, showAllSpaces]
  );
  const roomComponents = useMemo(() => spaceGroups.flatMap((g) => g.components), [spaceGroups]);

  // Existing saved photos when editing an existing defect
  const [existingPhotos, setExistingPhotos] = useState<DefectPhoto[]>(() =>
    editingDefect ? getDefectPhotos(editingDefect) : []
  );
  // Last removed saved photo, so the inspector can bring it back (تراجع)
  const [removedExisting, setRemovedExisting] = useState<{ photo: DefectPhoto; index: number } | null>(null);
  const handleRemoveExistingPhoto = (photoId: string) => {
    const idx = existingPhotos.findIndex((p) => p.id === photoId);
    if (idx < 0) return;
    setRemovedExisting({ photo: existingPhotos[idx], index: idx });
    setExistingPhotos((prev) => prev.filter((p) => p.id !== photoId));
  };
  const handleUndoRemoveExisting = () => {
    if (!removedExisting) return;
    const { photo, index } = removedExisting;
    setExistingPhotos((prev) => {
      if (prev.some((p) => p.id === photo.id)) return prev;
      const next = [...prev];
      next.splice(Math.min(index, next.length), 0, photo);
      return next;
    });
    setRemovedExisting(null);
  };

  const [selectedComponent, setSelectedComponent] = useState<string>(
    editingDefect?.component ??
      (initialComponent && roomComponents.includes(initialComponent)
        ? initialComponent
        : initialComponent || '')
  );
  const [section, setSection] = useState<SectionName>(
    editingDefect ? getDefectSection(editingDefect) : initialSection || 'تشطيبات'
  );
  const [actionType, setActionType] = useState<ActionType>(
    editingDefect ? getDefectActionType(editingDefect) : 'لازم'
  );
  const [findingType, setFindingType] = useState<FindingType>(
    editingDefect ? getDefectFindingType(editingDefect) : 'عيب'
  );
  const [title, setTitle] = useState(editingDefect?.title || '');
  const [description, setDescription] = useState(editingDefect?.description || '');
  const [recommendation, setRecommendation] = useState(editingDefect?.recommendation || '');
  const [sbcCode, setSbcCode] = useState(editingDefect?.sbcCode || '');
  const [titleError, setTitleError] = useState(false);

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const totalPhotosCount = existingPhotos.length + photos.length;

  const combinedLightboxPhotos = useMemo<LightboxPhotoItem[]>(() => {
    const savedItems: LightboxPhotoItem[] = existingPhotos.map((ph, idx) => ({
      id: ph.id,
      url: ph.url,
      alt: `صورة ${idx + 1}`,
      caption: `${floor} · ${room} — صورة ${idx + 1}`,
      annotations: idx === 0 ? editingDefect?.annotations : undefined,
    }));
    const newItems: LightboxPhotoItem[] = photos.map((ph, idx) => ({
      id: ph.id,
      url: ph.previewUrl || ph.downloadUrl,
      alt: `صورة ${existingPhotos.length + idx + 1}`,
      caption: `${floor} · ${room} — صورة ${existingPhotos.length + idx + 1}`,
    }));
    return [...savedItems, ...newItems];
  }, [existingPhotos, photos, floor, room, editingDefect?.annotations]);

  const handleSave = async (nextAction: 'camera' | 'room') => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setTitleError(true);
      titleInputRef.current?.focus();
      return;
    }

    setSaving(true);
    try {
      const newlyCapturedDefectPhotos: DefectPhoto[] = photos.map((p) => ({
        id: p.id,
        url: p.downloadUrl || `local://${p.id}`,
        storagePath: p.storagePath || '',
        syncState: p.syncState,
        createdAt: p.createdAt,
      }));

      if (isEditMode && editingDefect) {
        const mergedPhotos = [...existingPhotos, ...newlyCapturedDefectPhotos].slice(
          0,
          MAX_DEFECT_PHOTOS
        );
        const primary = mergedPhotos[0];

        await updateDefectItem(workspaceId, report.id, editingDefect.id, {
          component: selectedComponent || '',
          category: section,
          section,
          actionType,
          findingType,
          severity: actionTypeToLegacySeverity(actionType),
          title: cleanTitle.slice(0, 180),
          description: description.trim().slice(0, 2000),
          recommendation: recommendation.trim().slice(0, 1500),
          sbcCode: sbcCode.trim().slice(0, 60),
          photos: mergedPhotos,
          photoId: primary?.id || '',
          photoUrl: primary?.url || '',
          photoStoragePath: primary?.storagePath || '',
          photoSyncState: primary?.syncState || 'synced',
        });

        await Promise.all(
          newlyCapturedDefectPhotos.map((p, idx) =>
            bindQueuedPhotoToDefect(
              p.id,
              editingDefect.id,
              existingPhotos.length === 0 && idx === 0 ? 'before' : 'gallery'
            )
          )
        );

        onSaved('room', 'edit');
        return;
      }

      // Create mode
      const defectPhotos = newlyCapturedDefectPhotos.slice(0, MAX_DEFECT_PHOTOS);
      const primary = defectPhotos[0];

      const newDefectId = await addDefectToReport(workspaceId, report.id, {
        floor,
        room,
        component: selectedComponent || '',
        category: section,
        section,
        actionType,
        findingType,
        title: cleanTitle.slice(0, 180),
        description: description.trim().slice(0, 2000),
        sbcCode: sbcCode.trim().slice(0, 60),
        severity: actionTypeToLegacySeverity(actionType),
        recommendation: recommendation.trim().slice(0, 1500),
        resolutionStatus: 'open',
        reviewComment: '',
        photoId: primary?.id || '',
        photoUrl: primary?.url || '',
        photoStoragePath: primary?.storagePath || '',
        photoSyncState: primary?.syncState || 'synced',
        photos: defectPhotos,
        afterPhotoId: '',
        afterPhotoUrl: '',
        afterPhotoStoragePath: '',
        afterPhotoSyncState: 'synced',
        annotations: [],
        orderIndex: currentDefectCount,
      });

      await Promise.all(
        defectPhotos.map((p, index) =>
          bindQueuedPhotoToDefect(p.id, newDefectId, index === 0 ? 'before' : 'gallery')
        )
      );

      const cleanKey = `${floor}::${room}`;
      if (report.inspectedCleanRooms?.includes(cleanKey)) {
        await toggleInspectedCleanRoom(workspaceId, report, floor, room, false).catch(() => {});
      }

      onSaved(nextAction, 'create');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingDefect) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    try {
      await deleteDefectItem(workspaceId, report.id, editingDefect.id);
      onDeleted?.(editingDefect.id);
    } finally {
      setDeleting(false);
    }
  };

  // Show current room's SpaceType components as chips (+ preserve custom component if editing one)
  // — only the items of the chosen section
  const componentChipGroups = useMemo(() => {
    const groups = spaceGroups.map((g) => ({
      ...g,
      components: componentsForSection(notesLibrary, g.components, section),
    }));
    if (selectedComponent && groups.length > 0 && !groups.some((g) => g.components.includes(selectedComponent))) {
      const [first, ...rest] = groups;
      return [{ ...first, components: [selectedComponent, ...first.components] }, ...rest];
    }
    return groups;
  }, [spaceGroups, notesLibrary, section, selectedComponent]);

  const handleSelectSection = (next: SectionName) => {
    setSection(next);
    // A library item of another section no longer fits; an item the library doesn't know is kept
    if (
      getFindingsForComponent(notesLibrary, selectedComponent).length > 0 &&
      componentsForSection(notesLibrary, [selectedComponent], next).length === 0
    ) {
      setSelectedComponent('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/65 backdrop-blur-[2px] flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[92vh] bg-white dark:bg-[#131C24] border-t sm:border border-[#E2E8F0] dark:border-[#243240] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sheet Drag Handle & Header */}
        <div className="px-5 pt-3 pb-3 border-b border-[#E2E8F0] dark:border-[#243240] shrink-0">
          <div className="w-10 h-1.5 bg-[#CBD5E1] dark:bg-[#334155] rounded-full mx-auto mb-3 sm:hidden" />
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-medium text-[#0F5C4D] dark:text-[#34D399] truncate">
                {showAllSpaces
                  ? floor === room
                    ? floor
                    : `${floor} · ${room}`
                  : floor === room
                    ? `${floor} (${roomSpaceType})`
                    : `${floor} · ${room} (${roomSpaceType})`}
              </div>
              <h2 className="text-base font-display font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                {isEditMode ? 'تعديل الملاحظة' : 'تسجيل ملاحظة جديدة'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#F1F4F6] dark:hover:bg-[#1E293B]"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Required Title Field */}
          <div>
            <label className="flex items-center justify-between text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9] mb-1.5">
              <span>
                عنوان الملاحظة <span className="text-[#DC2626]">*</span>
              </span>
              <span className="text-[11px] font-normal text-[#64748B] dark:text-[#94A3B8]">
                إلزامي · باقي الحقول اختيارية
              </span>
            </label>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (titleError && e.target.value.trim()) setTitleError(false);
              }}
              placeholder="اكتب عنوان الملاحظة بوضوح..."
              className={`w-full min-h-[46px] px-3.5 rounded-xl border text-sm font-medium text-[#0F172A] dark:text-[#F1F5F9] bg-white dark:bg-[#0B1117] focus:outline-none ${
                titleError
                  ? 'border-[#DC2626] ring-1 ring-[#DC2626]/30'
                  : 'border-[#CBD5E1] dark:border-[#243240] focus:border-[#0F5C4D]'
              }`}
            />
            {titleError && (
              <p className="mt-1 text-xs font-medium text-[#DC2626]">
                يرجى إدخال عنوان الملاحظة قبل الحفظ.
              </p>
            )}
          </div>

          {/* Multi-Photo Strip (Existing Saved Photos + Newly Captured Photos + Open Camera) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                صور الملاحظة ({totalPhotosCount}/{MAX_DEFECT_PHOTOS})
              </span>
              <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                اختياري · اضغط على أي صورة للتكبير
              </span>
            </div>
            {removedExisting && (
              <div className="mb-2 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0F172A] text-white text-xs">
                <span>تم حذف صورة من الملاحظة</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleUndoRemoveExisting}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0F5C4D] text-white font-semibold active:scale-95"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>تراجع</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemovedExisting(null)}
                    className="p-1 rounded-lg text-white/70"
                    aria-label="إخفاء"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
            <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
              {totalPhotosCount < MAX_DEFECT_PHOTOS && (
                <button
                  type="button"
                  onClick={onAddMorePhotos}
                  className="w-20 h-20 rounded-xl border border-dashed border-[#0F5C4D] dark:border-[#34D399] bg-[#0F5C4D]/5 dark:bg-[#0F5C4D]/15 text-[#0F5C4D] dark:text-[#34D399] flex flex-col items-center justify-center gap-1 shrink-0 active:scale-95 transition-transform"
                >
                  <Camera className="w-5 h-5" />
                  <span className="text-[11px] font-medium">التقاط صور</span>
                </button>
              )}

              {existingPhotos.map((ph, idx) => (
                <div
                  key={`saved-${ph.id}`}
                  className="relative w-20 h-20 rounded-xl overflow-hidden border border-[#E2E8F0] dark:border-[#243240] shrink-0 bg-[#F1F4F6] dark:bg-[#0B1117]"
                >
                  <AnnotatedImage
                    photoUrl={ph.url}
                    photoId={ph.id}
                    annotations={idx === 0 ? editingDefect?.annotations : undefined}
                    alt={`صورة ${idx + 1}`}
                    workspaceId={workspaceId}
                    reportId={report.id}
                    onClick={() => setLightboxIndex(idx)}
                    className="w-full h-full cursor-zoom-in"
                  />
                  {idx === 0 && (
                    <span className="pointer-events-none absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] text-white font-medium">
                      رئيسية
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleRemoveExistingPhoto(ph.id)}
                    className="absolute top-1 left-1 w-6 h-6 rounded-full bg-black/75 text-white flex items-center justify-center"
                    aria-label="حذف الصورة"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              {photos.map((ph, idx) => {
                const displayIdx = existingPhotos.length + idx;
                return (
                  <div
                    key={`new-${ph.id}`}
                    className="relative w-20 h-20 rounded-xl overflow-hidden border border-[#0F5C4D]/60 shrink-0 bg-[#F1F4F6] dark:bg-[#0B1117]"
                  >
                    <img
                      src={ph.previewUrl}
                      alt={`صورة ${displayIdx + 1}`}
                      onClick={() => setLightboxIndex(displayIdx)}
                      className="w-full h-full object-cover cursor-zoom-in"
                    />
                    {displayIdx === 0 && (
                      <span className="pointer-events-none absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] text-white font-medium">
                        رئيسية
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemovePhoto(ph.id)}
                      className="absolute top-1 left-1 w-6 h-6 rounded-full bg-black/75 text-white flex items-center justify-center"
                      aria-label="حذف الصورة"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Optional Classification & Details (Thumb Buttons & Chips — ZERO dropdowns) */}
          <div className="space-y-3.5 pt-1">
            {/* Section (4 Buttons) */}
            <div>
              <label className="block text-xs font-medium text-[#334155] dark:text-[#CBD5E1] mb-1.5">
                القسم
              </label>
              <div className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#F1F4F6] dark:bg-[#0B1117]">
                {SECTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => handleSelectSection(s)}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                      section === s
                        ? 'bg-[#0F5C4D] text-white shadow-xs'
                        : 'text-[#475569] dark:text-[#94A3B8]'
                    }`}
                  >
                    {sectionLabel(s)}
                  </button>
                ))}
              </div>
            </div>

            {/* Action Type (طارئ / لازم / تكميلي) + Finding Type (عيب / خلل / نقص) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#334155] dark:text-[#CBD5E1] mb-1.5">
                  نوع الإجراء
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F1F4F6] dark:bg-[#0B1117]">
                  {ACTION_TYPES.map((act) => {
                    const meta = ACTION_TYPE_META[act];
                    const active = actionType === act;
                    return (
                      <button
                        key={act}
                        type="button"
                        onClick={() => setActionType(act)}
                        className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                          active
                            ? `bg-white dark:bg-[#1E293B] ${meta.textClass} shadow-xs`
                            : 'text-[#64748B] dark:text-[#94A3B8]'
                        }`}
                      >
                        {act}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] dark:text-[#CBD5E1] mb-1.5">
                  نوع الملاحظة
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F1F4F6] dark:bg-[#0B1117]">
                  {FINDING_TYPES.map((ft) => (
                    <button
                      key={ft}
                      type="button"
                      onClick={() => setFindingType(ft)}
                      className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                        findingType === ft
                          ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-[#F1F5F9] shadow-xs'
                          : 'text-[#64748B] dark:text-[#94A3B8]'
                      }`}
                    >
                      {ft}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Component Chips for Current Room SpaceType (Optional — NO dropdown) */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                  المكوّن (اختياري)
                </label>
                {selectedComponent && (
                  <button
                    type="button"
                    onClick={() => setSelectedComponent('')}
                    className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]"
                  >
                    مسح التحديد
                  </button>
                )}
              </div>
              {componentChipGroups.map((group) => (
              <div key={group.type} className="mb-1.5">
              <div className="flex flex-wrap gap-1.5">
                {group.components.map((comp) => {
                  const active = selectedComponent === comp;
                  return (
                    <button
                      key={comp}
                      type="button"
                      onClick={() => setSelectedComponent(active ? '' : comp)}
                      className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                        active
                          ? 'bg-[#0F5C4D] border-[#0F5C4D] text-white'
                          : 'bg-[#F8F9FA] dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240] text-[#334155] dark:text-[#CBD5E1]'
                      }`}
                    >
                      {comp}
                    </button>
                  );
                })}
              </div>
              </div>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#334155] dark:text-[#CBD5E1] mb-1">
                الوصف / ملاحظة موقعية (اختياري)
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="مثال: الجدار الشمالي بجوار النافذة..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#0B1117] text-xs leading-relaxed text-[#0F172A] dark:text-[#F1F5F9] focus:outline-none focus:border-[#0F5C4D]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#334155] dark:text-[#CBD5E1] mb-1">
                  التوصية الفنية (اختياري)
                </label>
                <textarea
                  rows={2}
                  value={recommendation}
                  onChange={(e) => setRecommendation(e.target.value)}
                  placeholder="إجراء المعالجة المقترح..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#0B1117] text-xs leading-relaxed text-[#0F172A] dark:text-[#F1F5F9] focus:outline-none focus:border-[#0F5C4D]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] dark:text-[#CBD5E1] mb-1">
                  المرجع (اختياري)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={sbcCode}
                  onChange={(e) => setSbcCode(e.target.value)}
                  placeholder="SBC 1101"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#0B1117] text-xs font-mono text-left text-[#0F172A] dark:text-[#F1F5F9] focus:outline-none focus:border-[#0F5C4D]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Thumb Action Bar */}
        {isEditMode ? (
          <div className="px-5 pt-3 pb-safe-3 border-t border-[#E2E8F0] dark:border-[#243240] bg-white dark:bg-[#131C24] flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={deleting || saving}
              onClick={handleDelete}
              className={`min-h-[48px] px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all disabled:opacity-50 shrink-0 ${
                confirmDelete
                  ? 'border-[#DC2626] bg-[#DC2626] text-white'
                  : 'border-[#DC2626]/35 bg-[#FEF2F2] dark:bg-[#DC2626]/15 text-[#DC2626] dark:text-[#F87171]'
              }`}
            >
              <Trash2 className="w-4 h-4" />
              <span>{deleting ? 'جاري الحذف...' : confirmDelete ? 'تأكيد الحذف؟' : 'حذف'}</span>
            </button>

            <button
              type="button"
              disabled={saving || deleting}
              onClick={() => handleSave('room')}
              className="flex-1 min-h-[48px] px-4 rounded-xl bg-[#0F5C4D] text-white text-sm font-semibold flex items-center justify-center gap-1.5 hover:bg-[#0B463B] active:scale-[0.98] transition-transform disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ التعديلات'}</span>
            </button>
          </div>
        ) : (
          <div className="px-5 pt-3 pb-safe-3 border-t border-[#E2E8F0] dark:border-[#243240] bg-white dark:bg-[#131C24] grid grid-cols-2 gap-2.5 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave('room')}
              className="min-h-[48px] px-3 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-[#0B463B] active:scale-[0.98] transition-transform disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ الملاحظة'}</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave('camera')}
              className="min-h-[48px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>حفظ وتصوير أخرى</span>
            </button>
          </div>
        )}
      </div>

      {lightboxIndex !== null && combinedLightboxPhotos.length > 0 && (
        <PhotoLightboxModal
          photos={combinedLightboxPhotos}
          initialIndex={lightboxIndex}
          workspaceId={workspaceId}
          reportId={report.id}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </div>
  );
};
