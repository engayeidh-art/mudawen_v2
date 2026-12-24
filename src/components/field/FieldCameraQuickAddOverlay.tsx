import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Check, Mic, Plus, X } from 'lucide-react';
import {
  LibraryFindingItem,
  NotesLibraryData,
  PhrasebookTemplate,
  SectionName,
  SpaceType,
} from '../../types/mudawwin';
import {
  PICKER_TABS,
  PICKER_TAB_META,
  PickerTab,
  SECTION_COLORS,
  SHORT_LABEL_MAX,
  findingLabel,
  getPickerSpaceGroups,
  getTabFindings,
  sectionForTab,
  normalizeSection,
} from '../../data/notesLibraryV5';
import { CapturedFieldPhoto } from './ContinuousCameraView';
import { ReuseNote } from '../../lib/clientProjects';
import { FieldReuseNotes, ReuseTab } from './FieldReuseNotes';

interface FieldCameraQuickAddOverlayProps {
  floor: string;
  room: string;
  roomSpaceType: SpaceType;
  /** Show the whole library grouped by space type (projects without rooms / account switch). */
  showAllSpaces?: boolean;
  notesLibrary: NotesLibraryData;
  customPhrasebook: PhrasebookTemplate[];
  photos: CapturedFieldPhoto[];
  selectedSection: PickerTab;
  selectedComponent: string;
  saving: boolean;
  onChangeSection: (section: PickerTab) => void;
  onChangeComponent: (component: string) => void;
  onSavePreset: (component: string, finding: LibraryFindingItem) => Promise<void> | void;
  onSavePhrasebookTemplate: (template: PhrasebookTemplate) => Promise<void> | void;
  onSaveCustom: (
    title: string,
    section: SectionName,
    component: string,
    opts?: { withVoice?: boolean; placeholderTitle?: boolean }
  ) => Promise<void> | void;
  onAddAnotherShot: () => void;
  onRemovePhoto: (photoId: string) => void;
  onClose: () => void;
  /** «تم رصدها» (this report) and «سابقة» (client project) one-tap lists. */
  recordedNotes?: ReuseNote[];
  pastNotes?: ReuseNote[];
  pastLabel?: string;
}

function normalizeArabicText(text: string): string {
  return (text || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .trim();
}

type SearchSuggestionItem =
  | {
      key: string;
      kind: 'library';
      title: string;
      component: string;
      finding: LibraryFindingItem;
      isCustom: false;
    }
  | {
      key: string;
      kind: 'phrasebook';
      title: string;
      template: PhrasebookTemplate;
      isCustom: boolean;
    };

/**
 * Ultra-compact Quick-Add overlay shown directly over the live camera
 * when tapping «تم (N)» in Mobile Field Mode.
 * Preserves existing layout (thumbnail, Title input + live suggestions on >=2 chars + Save button,
 * 4 Section buttons, filtered Room Component tiles, and preset Finding chips).
 */
const OTHER_COMPONENT = 'أخرى';

export const FieldCameraQuickAddOverlay: React.FC<FieldCameraQuickAddOverlayProps> = ({
  floor,
  room,
  roomSpaceType,
  showAllSpaces = false,
  notesLibrary,
  customPhrasebook,
  photos,
  selectedSection,
  selectedComponent,
  saving,
  onChangeSection,
  onChangeComponent,
  onSavePreset,
  onSavePhrasebookTemplate,
  onSaveCustom,
  onAddAnotherShot,
  onRemovePhoto,
  onClose,
  recordedNotes = [],
  pastNotes = [],
  pastLabel,
}) => {
  const [titleInput, setTitleInput] = useState('');
  const [reuseTab, setReuseTab] = useState<ReuseTab>(null);
  const [flashedKey, setFlashedKey] = useState<string | null>(null);

  // Strict SpaceType components for the active room
  const spaceGroups = useMemo(
    () => getPickerSpaceGroups(notesLibrary, roomSpaceType, showAllSpaces),
    [notesLibrary, roomSpaceType, showAllSpaces]
  );
  const roomComponents = useMemo(() => spaceGroups.flatMap((g) => g.components), [spaceGroups]);

  // Count room components per section so the 4-section row stays accurate
  const sectionCounts = useMemo(() => {
    const counts: Record<PickerTab, number> = { تشطيبات: 0, سباكة: 0, كهرباء: 0, أخرى: 0 };
    for (const tab of PICKER_TABS) {
      counts[tab] = roomComponents.filter((c) => getTabFindings(notesLibrary, c, tab).length > 0).length;
    }
    return counts;
  }, [notesLibrary, roomComponents]);

  // Components strictly belonging to current room's SpaceType AND having findings in selectedSection
  const filteredComponents = useMemo(() => {
    return roomComponents.filter((c) => getTabFindings(notesLibrary, c, selectedSection).length > 0);
  }, [notesLibrary, roomComponents, selectedSection]);

  // Same tiles, grouped under their space type when the whole library is shown
  const filteredGroups = useMemo(() => {
    const allowed = new Set(filteredComponents);
    return spaceGroups
      .map((g) => ({ type: g.type, components: g.components.filter((c) => allowed.has(c)) }))
      .filter((g) => g.components.length > 0);
  }, [spaceGroups, filteredComponents]);

  // Keep selectedComponent valid whenever room or section changes
  const activeComponent = useMemo(() => {
    if (selectedComponent && filteredComponents.includes(selectedComponent)) {
      return selectedComponent;
    }
    // «أخرى» is always offered: random notes and photos that fit no ready item
    if (selectedComponent === OTHER_COMPONENT) return OTHER_COMPONENT;
    // Section with no ready components → «أخرى» is taken automatically
    return filteredComponents[0] || 'أخرى';
  }, [selectedComponent, filteredComponents]);

  useEffect(() => {
    if (activeComponent !== selectedComponent) {
      onChangeComponent(activeComponent);
    }
  }, [activeComponent, selectedComponent, onChangeComponent]);

  // Preset findings strictly for activeComponent + selectedSection
  const presetFindings = useMemo(() => {
    if (!activeComponent) return [] as LibraryFindingItem[];
    return getTabFindings(notesLibrary, activeComponent, selectedSection);
  }, [notesLibrary, activeComponent, selectedSection]);

  // Live Arabic-normalized search suggestions when engineer types 2+ chars:
  // Order: (1) selected Section & Component -> (2) entire built-in library -> (3) personal phrasebook (max 8)
  const searchSuggestions = useMemo<SearchSuggestionItem[]>(() => {
    const rawTrimmed = titleInput.trim();
    if (rawTrimmed.length < 2) return [];
    const normQuery = normalizeArabicText(rawTrimmed);
    if (normQuery.length < 2) return [];

    const results: SearchSuggestionItem[] = [];
    const seenTitles = new Set<string>();

    const tryPushLibrary = (comp: string, finding: LibraryFindingItem, keyPrefix: string, idx: number) => {
      if (results.length >= 8) return;
      const normTitle = normalizeArabicText(finding.title);
      if (!`${normTitle} ${normalizeArabicText(finding.shortTitle || '')}`.includes(normQuery)) return;
      if (seenTitles.has(normTitle)) return;
      seenTitles.add(normTitle);
      results.push({
        key: `${keyPrefix}::${comp}::${idx}`,
        kind: 'library',
        title: finding.title,
        component: comp,
        finding,
        isCustom: false,
      });
    };

    // Tier 1: Selected Section & Component
    if (activeComponent) {
      presetFindings.forEach((f, idx) => tryPushLibrary(activeComponent, f, 'tier1', idx));
    }

    // Tier 2: All built-in library findings
    if (results.length < 8) {
      for (const compGroup of notesLibrary.components) {
        if (results.length >= 8) break;
        for (let idx = 0; idx < compGroup.findings.length; idx += 1) {
          if (results.length >= 8) break;
          tryPushLibrary(compGroup.component, compGroup.findings[idx], 'tier2', idx);
        }
      }
    }

    // Tier 3: Personal workspace phrasebook
    if (results.length < 8) {
      for (const tpl of customPhrasebook) {
        if (results.length >= 8) break;
        const normTitle = normalizeArabicText(tpl.title);
        if (!normTitle.includes(normQuery)) continue;
        if (seenTitles.has(normTitle)) continue;
        seenTitles.add(normTitle);
        results.push({
          key: `tier3::${tpl.id}`,
          kind: 'phrasebook',
          title: tpl.title,
          template: tpl,
          isCustom: Boolean(tpl.isCustom),
        });
      }
    }

    return results;
  }, [titleInput, activeComponent, presetFindings, notesLibrary, customPhrasebook]);

  const handleTapPreset = async (finding: LibraryFindingItem, idx: number) => {
    if (saving || !activeComponent) return;
    const key = `${activeComponent}::${selectedSection}::${idx}`;
    setTitleInput(finding.title);
    setFlashedKey(key);
    await onSavePreset(activeComponent, finding);
  };

  const handleTapSuggestion = async (item: SearchSuggestionItem) => {
    if (saving) return;
    setTitleInput(item.title);
    setFlashedKey(item.key);
    if (item.kind === 'library') {
      await onSavePreset(item.component, item.finding);
    } else {
      await onSavePhrasebookTemplate(item.template);
    }
  };

  // A free note keeps a real section; «أخرى» is only a picker tab
  const freeNoteSection = sectionForTab(notesLibrary, selectedSection, activeComponent);

  const handleSubmitCustom = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = titleInput.trim();
    if (!clean || saving) return;
    await onSaveCustom(clean, freeNoteSection, activeComponent);
  };

  // Save the shots without picking a note: typed title, or a placeholder to fill in later
  const handleQuickSave = async (withVoice: boolean) => {
    if (saving) return;
    const clean = titleInput.trim();
    const placeholder = withVoice
      ? `ملاحظة صوتية — ${activeComponent === OTHER_COMPONENT ? freeNoteSection : activeComponent}`
      : activeComponent === OTHER_COMPONENT
      ? `أخرى — ${freeNoteSection}`
      : `ملاحظة — ${activeComponent}`;
    await onSaveCustom(clean || placeholder, freeNoteSection, activeComponent, {
      withVoice,
      placeholderTitle: !clean,
    });
  };

  const sectionColor = PICKER_TAB_META[selectedSection];
  const trimmedTitle = titleInput.trim();
  const hasTypedTitle = trimmedTitle.length > 0;
  const showSuggestions = trimmedTitle.length >= 2;
  const primaryPhoto = photos[0];
  const useHorizontalFindings =
    presetFindings.length > 6 && presetFindings.some((f) => findingLabel(f).length > SHORT_LABEL_MAX);

  return (
    <>
    {/* Dim the camera behind; a tap there goes back to the camera (never snaps a photo) */}
    <div
      className="fixed inset-0 z-[69] bg-black/35"
      onClick={(e) => {
        e.stopPropagation();
        if (!saving) onClose();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      aria-hidden="true"
    />
    {/* Card raised off the bottom edge so the note chips sit in the thumb zone (mid / just below mid) */}
    <div
      className="fixed inset-x-2 bottom-[calc(17vh+env(safe-area-inset-bottom))] z-[70] max-h-[76vh] overflow-y-auto overscroll-contain bg-white dark:bg-[#131C24] text-[#0F172A] dark:text-[#F1F5F9] rounded-3xl border border-[#E2E8F0] dark:border-[#243240] shadow-2xl px-3.5 pt-2.5 pb-3"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="max-w-lg mx-auto space-y-2">
        {/* Compact Top Bar: Room context + Close button (keeps photos in strip) */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] font-bold text-[#0F5C4D] dark:text-[#34D399] truncate">
              {floor === room ? floor : `${floor} · ${room}`}
            </span>
            {!showAllSpaces && (
              <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] shrink-0">
                ({roomSpaceType})
              </span>
            )}
            {photos.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] text-[10px] font-mono font-bold shrink-0">
                {photos.length} {photos.length === 1 ? 'صورة' : 'صور'}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="w-7 h-7 rounded-lg bg-[#F1F4F6] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1] flex items-center justify-center shrink-0"
            aria-label="إغلاق والعودة للكاميرا"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Row 1: Primary Photo Thumbnail (+ add angle) + Title Input + Conditional Save Button */}
        <form onSubmit={handleSubmitCustom} className="flex items-center gap-2">
          <div className="flex items-center gap-1 shrink-0">
            {primaryPhoto ? (
              <div className="relative w-9 h-12 rounded-lg overflow-hidden border border-[#CBD5E1] dark:border-[#334155] bg-black shrink-0">
                <img
                  src={primaryPhoto.previewUrl}
                  alt="لقطة"
                  className="w-full h-full object-cover"
                />
                {photos.length > 1 && (
                  <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-[9px] font-mono font-bold text-white">
                    {photos.length}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onRemovePhoto(primaryPhoto.id)}
                  className="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-black/75 text-white flex items-center justify-center"
                  aria-label="حذف الصورة"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onAddAnotherShot}
                className="w-9 h-12 rounded-lg border border-dashed border-[#0F5C4D] text-[#0F5C4D] dark:text-[#34D399] flex items-center justify-center shrink-0"
                aria-label="التقاط صورة"
              >
                <Camera className="w-4 h-4" />
              </button>
            )}

            {primaryPhoto && (
              <button
                type="button"
                onClick={onAddAnotherShot}
                className="w-7 h-12 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F5C4D] dark:text-[#34D399] flex flex-col items-center justify-center shrink-0 active:scale-95"
                title="لقطة إضافية لنفس الملاحظة"
                aria-label="لقطة إضافية"
              >
                <Plus className="w-3.5 h-3.5" />
                <Camera className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Freehand Title Input (also drives instant Arabic search suggestions on >=2 chars) */}
          <input
            type="text"
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            placeholder="العنوان أو ابحث بالكتابة..."
            className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F5C4D]"
          />

          {/* Existing Save Button appears when engineer types a custom title */}
          {hasTypedTitle && (
            <button
              type="submit"
              disabled={saving}
              className="h-11 px-3.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-bold flex items-center gap-1 shrink-0 active:scale-95 transition-transform disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>{saving ? '...' : 'حفظ'}</span>
            </button>
          )}
          {/* Mic: save the shots here and record a voice note straight away (no note picking) */}
          <button
            type="button"
            disabled={saving}
            onClick={() => handleQuickSave(true)}
            className="h-11 w-11 rounded-xl bg-[#DC2626] text-white flex items-center justify-center shrink-0 active:scale-95 transition-transform disabled:opacity-50"
            aria-label="حفظ الصور وتسجيل ملاحظة صوتية"
            title="حفظ الصور وتسجيل ملاحظة صوتية"
          >
            <Mic className="w-5 h-5" />
          </button>
        </form>

        {/* Live Search Suggestions Strip (appears on >=2 typed chars: up to 8 ranked matches + always-last custom chip) */}
        {showSuggestions && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {searchSuggestions.map((item) => {
              const isFlashed = flashedKey === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={saving}
                  onClick={() => handleTapSuggestion(item)}
                  style={
                    !isFlashed && item.kind === 'library'
                      ? {
                          borderRightColor: SECTION_COLORS[normalizeSection(item.finding.section)].hex,
                          borderRightWidth: 4,
                        }
                      : undefined
                  }
                  className={`min-h-[34px] px-2.5 py-1 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 active:scale-[0.97] transition-all ${
                    isFlashed
                      ? 'border-[#16A34A] bg-[#DCFCE7] text-[#15803D]'
                      : item.isCustom
                      ? 'border-2 border-[#9333EA] bg-[#FAF5FF] dark:bg-[#9333EA]/15 text-[#7E22CE] dark:text-[#E9D5FF]'
                      : 'border-[#0F5C4D]/40 bg-[#F0FDF4] dark:bg-[#0F5C4D]/20 text-[#0F172A] dark:text-[#F1F5F9]'
                  }`}
                >
                  <span>{item.title}</span>
                  {item.isCustom && (
                    <span className="px-1 py-0.2 rounded bg-[#F3E8FF] text-[#7E22CE] text-[9.5px] font-bold">
                      جديدة
                    </span>
                  )}
                </button>
              );
            })}

            {/* Always-last chip: + إضافة "النص المكتوب" (saves custom with isCustom: true + adds to phrasebook) */}
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSubmitCustom()}
              className="min-h-[34px] px-2.5 py-1 rounded-xl border-2 border-[#9333EA] bg-[#FAF5FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#E9D5FF] text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1 active:scale-[0.97]"
            >
              <span>+ إضافة «{trimmedTitle}»</span>
            </button>
          </div>
        )}

        {/* «تم رصدها» / «سابقة»: one tap records a note already seen, with this photo */}
        {!showSuggestions && (
          <FieldReuseNotes
            compact
            recorded={recordedNotes}
            past={pastNotes}
            pastLabel={pastLabel}
            tab={reuseTab}
            onTab={setReuseTab}
            disabled={saving}
            justSavedKey={flashedKey}
            onPick={async (item) => {
              if (saving) return;
              setFlashedKey(item.key);
              await onSavePreset(item.component, item.finding);
            }}
          />
        )}

        {!reuseTab && (<>
        {/* Row 2: 4 Tabs Strip (المعماري / السباكة / الكهرباء / أخرى) */}
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#F1F4F6] dark:bg-[#0B1117]">
          {PICKER_TABS.map((sec) => {
            const active = selectedSection === sec;
            const count = sectionCounts[sec];
            return (
              <button
                key={sec}
                type="button"
                onClick={() => onChangeSection(sec)}
                style={
                  active
                    ? { backgroundColor: PICKER_TAB_META[sec].hex }
                    : count === 0
                    ? undefined
                    : { color: PICKER_TAB_META[sec].hex }
                }
                className={`h-9 rounded-lg text-[11px] font-bold transition-colors flex items-center justify-center gap-1 ${
                  active
                    ? 'text-white shadow-xs'
                    : count === 0
                    ? 'text-[#94A3B8] dark:text-[#475569]'
                    : ''
                }`}
              >
                <span>{PICKER_TAB_META[sec].label}</span>
              </button>
            );
          })}
        </div>

        {/* Row 3: Compact Component Tiles (STRICTLY current room SpaceType + selected section) */}
        {filteredComponents.length === 0 ? (
          <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1">
            <div
              style={{ backgroundColor: sectionColor.hex, borderColor: sectionColor.hex }}
              className="min-h-[36px] px-2 py-1 rounded-lg border text-white text-[11px] font-semibold flex items-center justify-center gap-1"
            >
              <Check className="w-3.5 h-3.5" />
              <span>أخرى</span>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleQuickSave(false)}
            style={{ backgroundColor: sectionColor.hex }}
            className="w-full min-h-[44px] rounded-xl text-white text-sm font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform disabled:opacity-50"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? '...' : hasTypedTitle ? `حفظ «${trimmedTitle}» تحت «أخرى»` : 'حفظ الصور تحت «أخرى»'}</span>
          </button>
          <div className="py-1 text-center text-[11px] font-semibold" style={{ color: sectionColor.hex }}>
            العنوان اختياري — تنحفظ تحت «أخرى»
          </div>
          </div>
        ) : (
          <>
            <div
              className={`grid grid-cols-3 gap-1 ${
                'max-h-[19vh] overflow-y-auto overscroll-contain'
              }`}
            >
              {filteredGroups.map((group) => (
              <React.Fragment key={group.type}>
              {showAllSpaces && (
                <div className="col-span-3 pt-1 text-[10px] font-bold text-[#0F5C4D] dark:text-[#34D399]">
                  {group.type}
                </div>
              )}
              {group.components.map((comp) => {
                const isSelected = activeComponent === comp;
                return (
                  <button
                    key={comp}
                    type="button"
                    onClick={() => onChangeComponent(comp)}
                    style={
                      isSelected
                        ? { backgroundColor: sectionColor.hex, borderColor: sectionColor.hex }
                        : { borderRightColor: sectionColor.hex }
                    }
                    className={`min-h-[36px] px-2 py-1 rounded-lg border border-r-[3px] text-[11px] font-semibold leading-tight text-center transition-colors ${
                      isSelected
                        ? 'text-white'
                        : 'bg-[#F8F9FA] dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240] text-[#334155] dark:text-[#CBD5E1]'
                    }`}
                  >
                    {comp}
                  </button>
                );
              })}
              </React.Fragment>
              ))}
              <button
                type="button"
                onClick={() => onChangeComponent(OTHER_COMPONENT)}
                style={
                  activeComponent === OTHER_COMPONENT
                    ? { backgroundColor: sectionColor.hex, borderColor: sectionColor.hex }
                    : { borderRightColor: sectionColor.hex }
                }
                className={`min-h-[36px] px-2 py-1 rounded-lg border border-r-[3px] border-dashed text-[11px] font-bold leading-tight text-center transition-colors truncate ${
                  activeComponent === OTHER_COMPONENT
                    ? 'text-white'
                    : 'bg-[#F8F9FA] dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240] text-[#334155] dark:text-[#CBD5E1]'
                }`}
              >
                أخرى
              </button>
            </div>

            {activeComponent === OTHER_COMPONENT && (
              <div className="pt-1 space-y-1.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleQuickSave(false)}
                  style={{ backgroundColor: sectionColor.hex }}
                  className="w-full min-h-[44px] rounded-xl text-white text-sm font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>{saving ? '...' : hasTypedTitle ? `حفظ «${trimmedTitle}» تحت «أخرى»` : 'حفظ الصور تحت «أخرى»'}</span>
                </button>
                <div className="text-center text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  العنوان اختياري، تقدر تكتبه بعدين من المكتب
                </div>
              </div>
            )}

            {/* Row 4: Preset Finding Chips (1-tap instant save -> returns to live camera) */}
            {presetFindings.length > 0 && (
              <div className="pt-1 border-t border-[#F1F4F6] dark:border-[#1E293B]">
                <div
                  className={
                    useHorizontalFindings
                      ? 'grid grid-rows-2 grid-flow-col auto-cols-max gap-1.5 overflow-x-auto no-scrollbar pb-0.5'
                      : 'grid grid-cols-2 gap-1.5'
                  }
                >
                  {presetFindings.map((finding, idx) => {
                    const key = `${activeComponent}::${selectedSection}::${idx}`;
                    const isFlashed = flashedKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={saving}
                        onClick={() => handleTapPreset(finding, idx)}
                        style={
                          isFlashed
                            ? undefined
                            : { borderRightColor: sectionColor.hex, backgroundColor: sectionColor.soft }
                        }
                        className={`min-h-[42px] px-2.5 py-1.5 rounded-xl border border-r-4 text-right text-[11px] font-semibold leading-snug transition-all active:scale-[0.97] flex items-center justify-between gap-1.5 ${
                          useHorizontalFindings ? 'max-w-[205px]' : ''
                        } ${
                          isFlashed
                            ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-[#16A34A]/25 text-[#15803D] dark:text-[#4ADE80]'
                            : 'border-[#CBD5E1] dark:border-[#243240] text-[#0F172A] dark:text-[#F1F5F9]'
                        }`}
                      >
                        <span className={useHorizontalFindings ? 'line-clamp-2' : 'text-xs'}>{findingLabel(finding)}</span>
                        {isFlashed && <Check className="w-3.5 h-3.5 shrink-0 stroke-[3]" />}
                      </button>
                    );
                  })}
                </div>
                {/* Not in the list: keep the shots under this same component */}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleQuickSave(false)}
                  style={{ borderColor: sectionColor.hex, color: sectionColor.hex }}
                  className="mt-1.5 w-full min-h-[42px] px-3 rounded-xl border border-dashed text-xs font-bold active:scale-[0.98] transition-transform disabled:opacity-50"
                >
                  {hasTypedTitle ? `حفظ «${trimmedTitle}» تحت «${activeComponent}»` : `ملاحظة أخرى في «${activeComponent}»`}
                </button>
              </div>
            )}
          </>
        )}
        </>)}
      </div>
    </div>
    </>
  );
};
