import { sectionLabel } from '../../data/notesLibraryV5';
import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Check, ChevronDown, Mic, Plus, X } from 'lucide-react';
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
  getFieldPickerGroups,
  getFindingsForComponent,
  getTabFindings,
  sectionForTab,
  normalizeSection,
} from '../../data/notesLibraryV5';
import { GuideGroup, GuideNote, GuideStep } from '../../lib/fieldGuide';
import { CapturedFieldPhoto } from './ContinuousCameraView';
import { ReuseNote } from '../../lib/clientProjects';
import { FieldReuseNotes, ReuseTab } from './FieldReuseNotes';
import { componentIcon } from './componentIcons';
import { PROJECT_NOTE_CLASS, ProjectNoteDot } from './ProjectNoteDot';

interface FieldCameraQuickAddOverlayProps {
  floor: string;
  room: string;
  roomSpaceType: SpaceType;
  /** Show the whole library in one list (projects without rooms / account switch). */
  showAllSpaces?: boolean;
  notesLibrary: NotesLibraryData;
  /** Typing a title also finds notes of other places. */
  searchLibrary?: NotesLibraryData;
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
  /** Guided walk: only this stop's notes, no sections or items to choose. */
  guideStep?: GuideStep;
  /** Height of the camera's top bar: the floor and the room stay in sight above the sheet. */
  topBar?: number;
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
 * Quick-Add sheet shown directly over the live camera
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
  searchLibrary = notesLibrary,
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
  guideStep,
  topBar = 0,
}) => {
  const [titleInput, setTitleInput] = useState('');
  const [reuseTab, setReuseTab] = useState<ReuseTab>(null);
  const [flashedKey, setFlashedKey] = useState<string | null>(null);
  /** Items of the stop whose rarer notes are open. */
  const [openMore, setOpenMore] = useState<Set<string>>(new Set());

  // Strict SpaceType components for the active room
  const spaceGroups = useMemo(
    () => getFieldPickerGroups(notesLibrary, roomSpaceType, showAllSpaces),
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
      for (const compGroup of searchLibrary.components) {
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
  }, [titleInput, activeComponent, presetFindings, searchLibrary, customPhrasebook]);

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
      ? `ملاحظة صوتية — ${activeComponent === OTHER_COMPONENT ? sectionLabel(freeNoteSection) : activeComponent}`
      : activeComponent === OTHER_COMPONENT
      ? `أخرى — ${sectionLabel(freeNoteSection)}`
      : `أخرى — ${activeComponent}`;
    await onSaveCustom(clean || placeholder, freeNoteSection, activeComponent, {
      withVoice,
      placeholderTitle: !clean,
    });
  };

  // «أخرى» of one item: the shots are kept under it, to be written in the office
  const handleOtherOf = async (group: GuideGroup) => {
    if (saving) return;
    const clean = titleInput.trim();
    const first = [...group.notes, ...group.more].find((n) => n.component === group.component);
    const section = normalizeSection(
      (first?.finding || getFindingsForComponent(notesLibrary, group.component)[0])?.section
    );
    setFlashedKey(`other::${group.name}`);
    await onSaveCustom(clean || `أخرى — ${group.name}`, section, group.component, { placeholderTitle: !clean });
  };

  const sectionColor = PICKER_TAB_META[selectedSection];
  const trimmedTitle = titleInput.trim();
  const hasTypedTitle = trimmedTitle.length > 0;
  const showSuggestions = trimmedTitle.length >= 2;
  const primaryPhoto = photos[0];
  const isOther = activeComponent === OTHER_COMPONENT;
  // Two even columns in library order; texts too long for half the width go below, full width
  const orderedFindings = presetFindings.map((finding, idx) => ({
    finding,
    idx,
    wide: presetFindings.length <= 3 || findingLabel(finding).length > SHORT_LABEL_MAX,
  }));
  orderedFindings.sort((a, b) => Number(a.wide) - Number(b.wide) || a.idx - b.idx);

  const guideGrid = (list: GuideNote[], named: boolean) => {
    const wide = (f: LibraryFindingItem) => findingLabel(f).length > SHORT_LABEL_MAX;
    // A full stop keeps to one screen with slightly lower buttons
    const full = guideStep!.groups.reduce((n, g) => n + g.notes.length, 0) > 11;
    return (
      <div className="grid grid-cols-2 grid-flow-row-dense gap-2">
        {list.map(({ component, finding }) => {
          const key = `guide::${component}::${finding.title}`;
          const isFlashed = flashedKey === key;
          return (
            <button
              key={key}
              type="button"
              disabled={saving}
              title={finding.title}
              onClick={async () => {
                if (saving) return;
                setFlashedKey(key);
                await onSavePreset(component, finding);
              }}
              style={
                isFlashed || finding.fromProject
                  ? undefined
                  : { backgroundColor: SECTION_COLORS[normalizeSection(finding.section)].soft }
              }
              className={`${full ? 'min-h-[50px] py-1' : 'min-h-[60px] py-2'} px-3.5 rounded-xl border text-right text-base font-bold leading-snug transition-all active:scale-[0.97] flex items-center gap-2 ${
                wide(finding) ? 'col-span-2' : ''
              } ${
                isFlashed
                  ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-[#16A34A]/25 text-[#15803D] dark:text-[#4ADE80]'
                  : finding.fromProject
                    ? PROJECT_NOTE_CLASS
                    : 'border-[#E2E8F0] dark:border-[#243240] text-[#0F172A] dark:text-[#F1F5F9]'
              }`}
            >
              {finding.fromProject && <ProjectNoteDot />}
              <span className="flex-1">
                {/* «صدأ» alone does not say of what, unless its group is named after it */}
                {!named && (
                  <span className="block text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">{component}</span>
                )}
                {findingLabel(finding)}
              </span>
              {isFlashed && <Check className="w-5 h-5 shrink-0 stroke-[3]" />}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <>
    {/* Dim the camera behind; a tap there goes back to the camera (never snaps a photo) */}
    <div
      style={{ top: topBar }}
      className="fixed inset-0 z-[69] bg-black/35"
      onClick={(e) => {
        e.stopPropagation();
        if (!saving) onClose();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      aria-hidden="true"
    />
    {/* Tall sheet with a fixed height: tabs stay in place, notes fill the middle, free note + mic sit at the thumb */}
    <div
      style={topBar ? { height: `calc(100dvh - ${topBar}px)` } : undefined}
      className="fixed inset-x-0 bottom-0 z-[70] h-[93dvh] flex flex-col bg-white dark:bg-[#131C24] text-[#0F172A] dark:text-[#F1F5F9] rounded-t-3xl border-t border-[#E2E8F0] dark:border-[#243240] shadow-2xl"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Where am I + back to the camera */}
      <div className="shrink-0 w-full max-w-lg mx-auto px-4 pt-2.5 pb-1.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-base font-display font-bold text-[#0F5C4D] dark:text-[#34D399] truncate">
            {guideStep ? guideStep.label : 'اختر الملاحظة'}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="w-11 h-11 rounded-xl bg-[#F1F4F6] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1] flex items-center justify-center shrink-0"
          aria-label="إغلاق والعودة للكاميرا"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain w-full max-w-lg mx-auto px-4 pb-3 space-y-3">
        {/* Shots + title / search */}
        <form onSubmit={handleSubmitCustom} className="flex items-center gap-2">
          {primaryPhoto && (
            <div className="relative w-14 h-14 rounded-xl overflow-hidden border border-[#CBD5E1] dark:border-[#334155] bg-black shrink-0">
              <img src={primaryPhoto.previewUrl} alt="لقطة" className="w-full h-full object-cover" />
              {photos.length > 1 && (
                <span className="absolute bottom-0.5 right-0.5 px-1.5 rounded-md bg-black/75 text-[11px] font-mono font-bold text-white">
                  {photos.length}
                </span>
              )}
              <button
                type="button"
                onClick={() => onRemovePhoto(primaryPhoto.id)}
                className="absolute top-0 left-0 w-6 h-6 rounded-br-lg bg-black/75 text-white flex items-center justify-center"
                aria-label="حذف الصورة"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={onAddAnotherShot}
            className="w-12 h-14 rounded-xl border border-dashed border-[#0F5C4D] dark:border-[#34D399] text-[#0F5C4D] dark:text-[#34D399] flex flex-col items-center justify-center shrink-0 active:scale-95"
            aria-label={primaryPhoto ? 'لقطة إضافية لنفس الملاحظة' : 'التقاط صورة'}
          >
            {primaryPhoto && <Plus className="w-4 h-4" />}
            <Camera className="w-5 h-5" />
          </button>

          {/* Free title (also drives instant search on >=2 chars) */}
          <input
            type="text"
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            placeholder="ابحث أو اكتب عنوانًا"
            className="flex-1 min-w-0 h-14 px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-sm font-medium text-[#0F172A] dark:text-[#F1F5F9] placeholder:text-[#64748B] dark:placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F5C4D]"
          />
          {hasTypedTitle && (
            <button
              type="submit"
              disabled={saving}
              className="h-14 px-4 rounded-xl bg-[#0F5C4D] text-white text-sm font-bold shrink-0 active:scale-95 transition-transform disabled:opacity-50"
            >
              {saving ? '...' : 'حفظ'}
            </button>
          )}
        </form>

        {/* Live Search Suggestions Strip (appears on >=2 typed chars: up to 8 ranked matches + always-last custom chip) */}
        {showSuggestions && (
          <div className="grid grid-cols-1 gap-2">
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
                  className={`min-h-[48px] px-3 py-2 rounded-xl border text-sm text-right font-semibold flex items-center justify-between gap-1.5 active:scale-[0.97] transition-all ${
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
              className="min-h-[48px] px-3 py-2 rounded-xl border-2 border-[#9333EA] bg-[#FAF5FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#E9D5FF] text-sm font-bold flex items-center gap-1 active:scale-[0.97]"
            >
              <span>+ إضافة «{trimmedTitle}»</span>
            </button>
          </div>
        )}

        {/* «تم رصدها» / «سابقة»: one tap records a note already seen, with this photo */}
        {!showSuggestions && !guideStep && (
          <FieldReuseNotes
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

        {guideStep && !showSuggestions && (
          <>
            {guideStep.groups.map((g) => {
              const open = openMore.has(g.name);
              return (
                <section key={g.name} className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <h3 className="flex-1 min-w-0 truncate text-sm font-bold text-[#334155] dark:text-[#CBD5E1]">{g.name}</h3>
                    {g.more.length > 0 && (
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-label={`مزيد من ملاحظات ${g.name}`}
                        onClick={() =>
                          setOpenMore((cur) => {
                            const next = new Set(cur);
                            if (!next.delete(g.name)) next.add(g.name);
                            return next;
                          })
                        }
                        className="h-10 px-3 rounded-xl bg-[#F1F4F6] dark:bg-[#1E293B] text-[13px] font-bold text-[#334155] dark:text-[#CBD5E1] inline-flex items-center gap-1 shrink-0 active:scale-95 transition-transform"
                      >
                        <span>{open ? 'أقل' : `مزيد (${g.more.length})`}</span>
                        <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      aria-label={`أخرى في ${g.name}`}
                      onClick={() => void handleOtherOf(g)}
                      className={`h-10 px-3.5 rounded-xl border-2 border-dashed text-[13px] font-bold shrink-0 active:scale-95 transition-transform disabled:opacity-50 ${
                        flashedKey === `other::${g.name}`
                          ? 'border-[#16A34A] bg-[#DCFCE7] text-[#15803D]'
                          : 'border-[#94A3B8] dark:border-[#475569] text-[#475569] dark:text-[#CBD5E1]'
                      }`}
                    >
                      أخرى
                    </button>
                  </div>
                  {g.notes.length > 0 && guideGrid(g.notes, !g.notes.some((n) => n.finding.fromProject))}
                  {open && guideGrid(g.more, true)}
                </section>
              );
            })}
          </>
        )}

        {!reuseTab && !showSuggestions && !guideStep && (<>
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
                className={`h-12 rounded-lg text-sm font-bold transition-colors flex items-center justify-center gap-1 ${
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

        {/* Components of this tab in the current space */}
        <div className="space-y-2">
          {filteredGroups.map((group, groupIdx) => (
            <React.Fragment key={group.type}>
              <div className="grid grid-cols-3 gap-2">
                {group.components.map((comp) => {
                  const isSelected = activeComponent === comp;
                  const Icon = componentIcon(comp);
                  return (
                    <button
                      key={comp}
                      type="button"
                      onClick={() => onChangeComponent(comp)}
                      aria-pressed={isSelected}
                      style={
                        isSelected ? { backgroundColor: sectionColor.hex, borderColor: sectionColor.hex } : undefined
                      }
                      className={`min-h-[60px] px-1.5 py-2 rounded-xl border flex flex-col items-center justify-center gap-1 text-[13px] font-semibold leading-tight text-center transition-colors ${
                        isSelected
                          ? 'text-white'
                          : 'bg-[#F8F9FA] dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240] text-[#334155] dark:text-[#CBD5E1]'
                      }`}
                    >
                      <Icon
                        className="w-5 h-5 shrink-0"
                        style={isSelected ? undefined : { color: sectionColor.hex }}
                        aria-hidden="true"
                      />
                      <span>{comp}</span>
                    </button>
                  );
                })}
                {/* A shot that fits no component at all */}
                {groupIdx === filteredGroups.length - 1 && (
                  <button
                    type="button"
                    onClick={() => onChangeComponent(OTHER_COMPONENT)}
                    aria-pressed={isOther}
                    style={isOther ? { backgroundColor: sectionColor.hex, borderColor: sectionColor.hex } : undefined}
                    className={`min-h-[60px] px-1.5 py-2 rounded-xl border border-dashed text-[13px] font-semibold leading-tight ${
                      isOther
                        ? 'text-white'
                        : 'border-[#94A3B8] dark:border-[#475569] text-[#475569] dark:text-[#CBD5E1]'
                    }`}
                  >
                    بدون بند
                  </button>
                )}
              </div>
            </React.Fragment>
          ))}
        </div>

        {/* Ready notes: one tap saves and returns to the live camera */}
        {orderedFindings.length > 0 && (
          <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#243240] grid grid-cols-2 gap-2">
            {orderedFindings.map(({ finding, idx, wide }) => {
              const key = `${activeComponent}::${selectedSection}::${idx}`;
              const isFlashed = flashedKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={saving}
                  title={finding.title}
                  onClick={() => handleTapPreset(finding, idx)}
                  style={isFlashed || finding.fromProject ? undefined : { backgroundColor: sectionColor.soft }}
                  className={`min-h-[50px] px-3.5 py-2 rounded-xl border text-right text-[15px] font-semibold leading-snug transition-all active:scale-[0.97] flex items-center justify-between gap-1.5 ${
                    wide ? 'col-span-2' : ''
                  } ${
                    isFlashed
                      ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-[#16A34A]/25 text-[#15803D] dark:text-[#4ADE80]'
                      : finding.fromProject
                      ? PROJECT_NOTE_CLASS
                      : 'border-[#E2E8F0] dark:border-[#243240] text-[#0F172A] dark:text-[#F1F5F9]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    {finding.fromProject && <ProjectNoteDot />}
                    <span>{findingLabel(finding)}</span>
                  </span>
                  {isFlashed && <Check className="w-5 h-5 shrink-0 stroke-[3]" />}
                </button>
              );
            })}
          </div>
        )}
        </>)}
      </div>

      {/* Thumb bar: keep the shots under the open component without a ready note, or talk */}
      <div className="shrink-0 border-t border-[#E2E8F0] dark:border-[#243240]">
        <div className="w-full max-w-lg mx-auto px-4 pt-3 pb-safe-3 flex items-center gap-2">
          {/* In the guided walk every item has its own «أخرى» */}
          {(!guideStep || hasTypedTitle) && (<button
            type="button"
            disabled={saving}
            onClick={() => handleQuickSave(false)}
            style={{ borderColor: sectionColor.hex, color: sectionColor.hex }}
            className="flex-1 min-w-0 min-h-[52px] px-3 rounded-xl border-2 border-dashed text-sm font-bold active:scale-[0.98] transition-transform disabled:opacity-50"
          >
            <span className="block truncate">
              {saving
                ? '...'
                : hasTypedTitle
                ? `حفظ «${trimmedTitle}»`
                : isOther
                ? 'أخرى — بدون بند'
                : `أخرى — ${activeComponent}`}
            </span>
          </button>)}
          <button
            type="button"
            disabled={saving}
            onClick={() => handleQuickSave(true)}
            className="min-h-[52px] px-4 rounded-xl bg-[#DC2626] text-white text-sm font-bold flex items-center justify-center gap-1.5 shrink-0 only:flex-1 active:scale-95 transition-transform disabled:opacity-50"
            aria-label="حفظ الصور وتسجيل ملاحظة صوتية"
          >
            <Mic className="w-5 h-5" />
            <span>صوت</span>
          </button>
        </div>
      </div>
    </div>
    </>
  );
};
