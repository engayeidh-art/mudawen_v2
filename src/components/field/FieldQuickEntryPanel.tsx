import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Mic, PenLine, Search, X } from 'lucide-react';
import { LibraryFindingItem, NotesLibraryData, SectionName, SpaceType } from '../../types/mudawwin';
import {
  ACTION_TYPE_META,
  SECTIONS,
  SECTION_COLORS,
  SECTION_META,
  getFindingsForComponent,
  searchLibraryFindings,
  getPickerSpaceGroups,
  normalizeSection,
} from '../../data/notesLibraryV5';
import { ReuseNote } from '../../lib/clientProjects';
import { FieldReuseNotes, ReuseTab } from './FieldReuseNotes';

export interface QuickPanelReuseProps {
  recorded: ReuseNote[];
  past: ReuseNote[];
  pastLabel?: string;
  projects?: { id: string; name: string }[];
  onLinkProject?: (projectId: string) => void;
  onPick: (item: ReuseNote) => void;
}

const SECTION_LONG_LABEL: Record<SectionName, string> = {
  إنشاء: 'الإنشاء والعزل',
  تشطيبات: 'معماري / تشطيبات',
  كهرباء: 'الكهرباء والسلامة',
  سباكة: 'السباكة والتكييف',
};

const SECTION_ACCENT_STYLE: Record<
  SectionName,
  { border: string; badge: string; activeBg: string }
> = {
  إنشاء: {
    border: 'hover:border-[#0F5C4D]',
    badge: 'text-[#0F5C4D] dark:text-[#34D399]',
    activeBg: 'bg-[#0F5C4D]/10 dark:bg-[#0F5C4D]/25 border-[#0F5C4D]/35',
  },
  تشطيبات: {
    border: 'hover:border-[#334155]',
    badge: 'text-[#334155] dark:text-[#E2E8F0]',
    activeBg: 'bg-[#334155]/10 dark:bg-[#334155]/30 border-[#334155]/35',
  },
  كهرباء: {
    border: 'hover:border-[#B45309]',
    badge: 'text-[#B45309] dark:text-[#FBBF24]',
    activeBg: 'bg-[#B45309]/10 dark:bg-[#B45309]/25 border-[#B45309]/35',
  },
  سباكة: {
    border: 'hover:border-[#1D4ED8]',
    badge: 'text-[#1D4ED8] dark:text-[#60A5FA]',
    activeBg: 'bg-[#1D4ED8]/10 dark:bg-[#1D4ED8]/25 border-[#1D4ED8]/35',
  },
};

interface FieldQuickEntryPanelProps {
  notesLibrary: NotesLibraryData;
  roomSpaceType: SpaceType;
  /** Show the whole library grouped by space type (projects without rooms / account switch). */
  showAllSpaces?: boolean;
  selectedSection: SectionName | null;
  selectedComponent: string | null;
  justSavedKey: string | null;
  savingPresetKey: string | null;
  onSelectSection: (section: SectionName | null) => void;
  onSelectComponent: (component: string | null) => void;
  onInstantSaveFinding: (component: string, finding: LibraryFindingItem, key: string) => void;
  /** Section with no components: record a free note under «أخرى» (by writing or with the camera). */
  onAddOtherNote?: (section: SectionName, via: 'write' | 'camera') => void;
  /** «أخرى» above the search: a note that is not in the library (typed, or spoken in voice mode). */
  onOpenOther?: (section: SectionName | null) => void;
  voiceForOther?: boolean;
  /** «تم رصدها» / «سابقة» chips next to the sections. */
  reuse?: QuickPanelReuseProps;
}

/**
 * Field-only Quick Entry (Mobile Default):
 * 1) 4 large section buttons (choosing one hides the other 3, with a back button to switch).
 * 2) Component tiles grid strictly matching the current room's SpaceType & selected section.
 * 3) Tapping a component opens its findings directly beneath that component row.
 * 4) Tapping a finding saves immediately with ✓ feedback (no Save button, no modal, no dropdowns).
 */
export const FieldQuickEntryPanel: React.FC<FieldQuickEntryPanelProps> = ({
  notesLibrary,
  roomSpaceType,
  showAllSpaces = false,
  selectedSection,
  selectedComponent,
  justSavedKey,
  savingPresetKey,
  onSelectSection,
  onSelectComponent,
  onInstantSaveFinding,
  onAddOtherNote,
  onOpenOther,
  voiceForOther = false,
  reuse,
}) => {
  const [query, setQuery] = useState('');
  const [reuseTab, setReuseTab] = useState<ReuseTab>(null);
  const findingsBoxRef = useRef<HTMLDivElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  const [cols, setCols] = useState<number>(() =>
    typeof window !== 'undefined' && window.matchMedia('(min-width: 640px)').matches ? 3 : 2
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 640px)');
    const update = () => setCols(mq.matches ? 3 : 2);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Current room's SpaceType components — or the whole library grouped by space type
  const spaceGroups = useMemo(
    () => getPickerSpaceGroups(notesLibrary, roomSpaceType, showAllSpaces),
    [notesLibrary, roomSpaceType, showAllSpaces]
  );
  const roomComponents = useMemo(() => spaceGroups.flatMap((g) => g.components), [spaceGroups]);

  // Count how many components in this room's SpaceType have findings for each of the 4 sections
  const sectionComponentCounts = useMemo(() => {
    const map: Record<SectionName, number> = {
      إنشاء: 0,
      تشطيبات: 0,
      كهرباء: 0,
      سباكة: 0,
    };
    for (const sec of SECTIONS) {
      map[sec] = roomComponents.filter((comp) =>
        getFindingsForComponent(notesLibrary, comp).some(
          (f) => normalizeSection(f.section) === sec
        )
      ).length;
    }
    return map;
  }, [notesLibrary, roomComponents]);

  // Only components belonging to this room's SpaceType that have findings in selectedSection
  const sectionComponents = useMemo(() => {
    if (!selectedSection) return [] as { name: string; count: number }[];
    return roomComponents
      .map((comp) => ({
        name: comp,
        count: getFindingsForComponent(notesLibrary, comp).filter(
          (f) => normalizeSection(f.section) === selectedSection
        ).length,
      }))
      .filter((item) => item.count > 0);
  }, [notesLibrary, roomComponents, selectedSection]);

  // Findings strictly for selectedComponent + selectedSection
  const selectedFindings = useMemo(() => {
    if (!selectedSection || !selectedComponent) return [] as LibraryFindingItem[];
    return getFindingsForComponent(notesLibrary, selectedComponent).filter(
      (f) => normalizeSection(f.section) === selectedSection
    );
  }, [notesLibrary, selectedComponent, selectedSection]);

  // Quick search (2+ letters) across every finding of this room's components, all sections
  const searchHits = useMemo(
    () => searchLibraryFindings(notesLibrary, query, roomComponents, 12),
    [notesLibrary, query, roomComponents]
  );
  const isSearching = query.trim().length >= 2;

  // Bring the findings to the middle of the screen (thumb zone) when a component opens
  useEffect(() => {
    if (!selectedComponent || !selectedSection) return;
    const id = window.requestAnimationFrame(() => {
      const el = findingsBoxRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const target = window.innerHeight * 0.42;
      if (Math.abs(top - target) > 40) window.scrollBy({ top: top - target, behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(id);
  }, [selectedComponent, selectedSection]);

  // Same for search results while typing
  useEffect(() => {
    if (!isSearching) return;
    const el = searchBoxRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const target = window.innerHeight * 0.3;
    if (top > target + 40) window.scrollBy({ top: top - target, behavior: 'smooth' });
  }, [isSearching]);

  // Chunk components into rows (per space group) so tapping any tile reveals its findings
  // DIRECTLY underneath its row
  const componentRowGroups = useMemo(() => {
    const countByName = new Map(sectionComponents.map((c) => [c.name, c]));
    return spaceGroups
      .map((g) => {
        const items = g.components
          .map((name) => countByName.get(name))
          .filter((c): c is { name: string; count: number } => Boolean(c));
        const rows: { name: string; count: number }[][] = [];
        for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols));
        return { type: g.type, rows };
      })
      .filter((g) => g.rows.length > 0);
  }, [sectionComponents, spaceGroups, cols]);

  const searchBlock = (
    <div ref={searchBoxRef} className="space-y-2">
      {onOpenOther && (
        <button
          type="button"
          onClick={() => onOpenOther(selectedSection)}
          disabled={Boolean(savingPresetKey)}
          className="w-full min-h-[42px] rounded-xl border border-dashed border-[#0F5C4D]/60 bg-[#0F5C4D]/5 dark:bg-[#0F5C4D]/15 text-[#0F5C4D] dark:text-[#34D399] text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          {voiceForOther ? <Mic className="w-4 h-4" /> : <PenLine className="w-4 h-4" />}
          <span>أخرى</span>
          <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
            {voiceForOther ? 'ملاحظة مو بالمكتبة، اكتبها أو سجّلها' : 'ملاحظة مو بالمكتبة'}
          </span>
        </button>
      )}
      <div className="relative">
        <Search className="w-4 h-4 text-[#94A3B8] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ابحث بحرفين… (تسر، تشقق، فيش)"
          className="w-full min-h-[42px] pr-9 pl-9 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-sm text-[#0F172A] dark:text-[#F1F5F9] focus:outline-none focus:border-[#0F5C4D]"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute left-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-[#64748B]"
            aria-label="مسح البحث"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      {isSearching && (
        searchHits.length === 0 ? (
          <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] text-center py-2">
            ما فيه نتيجة لـ «{query.trim()}» — جرّب كلمة ثانية أو سجّل ملاحظة جديدة.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-1.5">
            {searchHits.map((hit) => {
              const sec = normalizeSection(hit.finding.section);
              const color = SECTION_COLORS[sec];
              const itemKey = `${hit.component}::${sec}::${hit.index}`;
              const isJustSaved = justSavedKey === itemKey;
              const isSavingThis = savingPresetKey === itemKey;
              return (
                <button
                  key={itemKey}
                  type="button"
                  disabled={Boolean(savingPresetKey)}
                  onClick={() => onInstantSaveFinding(hit.component, hit.finding, itemKey)}
                  style={{ borderRightColor: color.hex, backgroundColor: isJustSaved ? undefined : color.soft }}
                  className={`text-right p-2.5 rounded-xl border border-r-4 transition-all active:scale-[0.98] flex items-center justify-between gap-2 ${
                    isJustSaved
                      ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-[#16A34A]/25'
                      : 'border-[#E2E8F0] dark:border-[#243240]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9] leading-snug">
                      {hit.finding.title}
                    </div>
                    <div className="text-[10px] mt-0.5 text-[#64748B] dark:text-[#94A3B8]">
                      <span className="font-bold" style={{ color: color.hex }}>{sec}</span> · {hit.component}
                    </div>
                  </div>
                  {isJustSaved ? (
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#16A34A] shrink-0">
                      <Check className="w-4 h-4 stroke-[3]" />
                      <span>تم</span>
                    </span>
                  ) : isSavingThis ? (
                    <span className="text-[10px] text-[#64748B] shrink-0">...</span>
                  ) : (
                    <span className={`text-[11px] font-semibold shrink-0 ${ACTION_TYPE_META[hit.finding.actionType].textClass}`}>
                      {hit.finding.actionType}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )
      )}
    </div>
  );

  const reuseBlock = reuse ? (
    <FieldReuseNotes
      recorded={reuse.recorded}
      past={reuse.past}
      pastLabel={reuse.pastLabel}
      projects={reuse.projects}
      onLinkProject={reuse.onLinkProject}
      tab={reuseTab}
      onTab={setReuseTab}
      onPick={reuse.onPick}
      disabled={Boolean(savingPresetKey)}
      justSavedKey={justSavedKey}
      savingKey={savingPresetKey}
    />
  ) : null;

  // Step 1: 4 Big Section Buttons (no section picked yet)
  if (selectedSection === null) {
    return (
      <div className="pt-2.5 border-t border-[#F1F4F6] dark:border-[#1E293B] space-y-2">
        {searchBlock}
        {!isSearching && reuseBlock}
        {!isSearching && !reuseTab && (<>
        <div className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
          اختر القسم للتسجيل الفوري:
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {SECTIONS.map((sec) => {
            const count = sectionComponentCounts[sec];
            const accent = SECTION_ACCENT_STYLE[sec];
            return (
              <button
                key={sec}
                type="button"
                onClick={() => {
                  onSelectSection(sec);
                  onSelectComponent(null);
                }}
                style={{ borderRightColor: SECTION_COLORS[sec].hex, backgroundColor: SECTION_COLORS[sec].soft }}
                className={`min-h-[72px] px-4 py-3 rounded-xl border border-r-[6px] border-[#CBD5E1] dark:border-[#243240] ${accent.border} active:scale-[0.98] transition-all flex flex-col items-start justify-center gap-0.5 text-right ${
                  count === 0 ? 'opacity-55' : ''
                }`}
              >
                <div className="w-full flex items-baseline justify-between gap-2">
                  <span
                    className="text-base font-display font-bold"
                    style={{ color: SECTION_COLORS[sec].hex }}
                  >
                    {sec}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                    {count}
                  </span>
                </div>
                <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  {SECTION_LONG_LABEL[sec]}
                </span>
              </button>
            );
          })}
        </div>
        </>)}
      </div>
    );
  }

  // Step 2 & 3: Selected Section active (other 3 hidden) -> Component Grid -> Inline Findings under tapped row
  const color = SECTION_COLORS[selectedSection];

  return (
    <div className="pt-2.5 border-t border-[#F1F4F6] dark:border-[#1E293B] space-y-2.5">
      {searchBlock}
      {!isSearching && reuseBlock}
      {!isSearching && !reuseTab && (<>
      {/* Active Section Header + Back button to switch section */}
      <div
        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-r-[6px]"
        style={{ borderColor: `${color.hex}55`, borderRightColor: color.hex, backgroundColor: color.soft }}
      >
        <div className="min-w-0">
          <span className="text-xs font-bold" style={{ color: color.hex }}>{selectedSection}</span>
          <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8] mr-1.5">
            · {SECTION_LONG_LABEL[selectedSection]}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            onSelectSection(null);
            onSelectComponent(null);
          }}
          className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#131C24] border border-[#CBD5E1] dark:border-[#334155] text-[11px] font-semibold text-[#0F172A] dark:text-[#F1F5F9] flex items-center gap-1 shrink-0 active:scale-95 transition-transform"
        >
          <ArrowRight className="w-3.5 h-3.5" />
          <span>الأقسام</span>
        </button>
      </div>

      {sectionComponents.length === 0 ? (
        // No ready components in this section: «أخرى» is picked automatically → straight to the note
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div
              style={{ backgroundColor: color.hex, borderColor: color.hex }}
              className="min-h-[48px] px-3 py-2 rounded-xl border text-white flex items-center justify-between gap-1.5"
            >
              <span className="text-xs font-semibold">أخرى</span>
              <Check className="w-4 h-4" />
            </div>
          </div>
          <div
            className="rounded-xl border-2 p-3 space-y-2"
            style={{ borderColor: `${color.hex}66`, backgroundColor: color.soft }}
          >
            <p className="text-[11px] font-semibold" style={{ color: color.hex }}>
              {showAllSpaces
                ? `ما فيه بنود جاهزة لقسم «${selectedSection}» — سجّل ملاحظتك تحت «أخرى»`
                : `ما فيه بنود جاهزة لقسم «${selectedSection}» في (${roomSpaceType}) — سجّل ملاحظتك تحت «أخرى»`}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onAddOtherNote?.(selectedSection, 'camera')}
                style={{ backgroundColor: color.hex }}
                className="min-h-[46px] rounded-xl text-white text-xs font-bold active:scale-[0.98]"
              >
                تصوير + ملاحظة
              </button>
              <button
                type="button"
                onClick={() => onAddOtherNote?.(selectedSection, 'write')}
                style={{ borderColor: color.hex, color: color.hex }}
                className="min-h-[46px] rounded-xl border-2 bg-white dark:bg-[#131C24] text-xs font-bold active:scale-[0.98]"
              >
                كتابة ملاحظة
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {componentRowGroups.map((group) => (
          <div key={group.type} className="space-y-2">
          {showAllSpaces && (
            <div className="pt-1 text-[11px] font-bold text-[#0F5C4D] dark:text-[#34D399]">
              {group.type}
            </div>
          )}
          {group.rows.map((row, rowIdx) => {
            const activeInThisRow = row.find((c) => c.name === selectedComponent);
            return (
              <div key={`row-${group.type}-${rowIdx}`} className="space-y-2">
                {/* Component Tiles Row (2 cols on mobile, 3 cols on sm+) */}
                <div className={`grid gap-2 ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  {row.map((comp) => {
                    const isSelected = selectedComponent === comp.name;
                    return (
                      <button
                        key={comp.name}
                        type="button"
                        onClick={() => onSelectComponent(isSelected ? null : comp.name)}
                        style={
                          isSelected
                            ? { backgroundColor: color.hex, borderColor: color.hex }
                            : { borderRightColor: color.hex }
                        }
                        className={`min-h-[48px] px-3 py-2 rounded-xl border border-r-4 text-right transition-all active:scale-[0.98] flex items-center justify-between gap-1.5 ${
                          isSelected
                            ? 'text-white shadow-xs'
                            : 'bg-[#F8F9FA] dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240] text-[#0F172A] dark:text-[#F1F5F9]'
                        }`}
                      >
                        <span className="text-xs font-semibold leading-snug">{comp.name}</span>
                        <span
                          className={`font-mono text-[10px] shrink-0 ${
                            isSelected ? 'text-white/80' : 'text-[#64748B] dark:text-[#94A3B8]'
                          }`}
                        >
                          {comp.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Findings appear DIRECTLY beneath the tapped component's row */}
                {activeInThisRow && selectedFindings.length > 0 && (
                  <div
                    ref={findingsBoxRef}
                    className="rounded-xl border-2 p-2.5 space-y-2 scroll-mt-24"
                    style={{ borderColor: `${color.hex}66`, backgroundColor: color.soft }}
                  >
                    <div
                      className="flex items-center justify-between gap-2 text-[11px] font-semibold"
                      style={{ color: color.hex }}
                    >
                      <span>
                        ملاحظات «{activeInThisRow.name}» ({selectedFindings.length}) — اضغط للحفظ فوراً
                      </span>
                      <button
                        type="button"
                        onClick={() => onSelectComponent(null)}
                        className="text-[#64748B] dark:text-[#94A3B8] font-medium shrink-0 px-1.5 py-0.5"
                      >
                        إغلاق
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {selectedFindings.map((finding, idx) => {
                        const itemKey = `${activeInThisRow.name}::${selectedSection}::${idx}`;
                        const isJustSaved = justSavedKey === itemKey;
                        const isSavingThis = savingPresetKey === itemKey;
                        const actMeta = ACTION_TYPE_META[finding.actionType];
                        return (
                          <button
                            key={itemKey}
                            type="button"
                            disabled={Boolean(savingPresetKey)}
                            onClick={() =>
                              onInstantSaveFinding(activeInThisRow.name, finding, itemKey)
                            }
                            style={isJustSaved ? undefined : { borderRightColor: color.hex }}
                            className={`min-h-[52px] text-right p-2.5 rounded-xl border border-r-4 transition-all active:scale-[0.98] flex items-center justify-between gap-2 ${
                              isJustSaved
                                ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-[#16A34A]/25'
                                : 'border-[#E2E8F0] dark:border-[#243240] bg-white dark:bg-[#131C24]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9] leading-snug">
                                {finding.title}
                              </div>
                              <div className="text-[10px] text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                                {finding.findingType}
                              </div>
                            </div>
                            {isJustSaved ? (
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#16A34A] dark:text-[#4ADE80] shrink-0">
                                <Check className="w-4 h-4 stroke-[3]" />
                                <span>تم</span>
                              </span>
                            ) : isSavingThis ? (
                              <span className="text-[10px] text-[#64748B] shrink-0">...</span>
                            ) : (
                              <span className={`text-[11px] font-semibold shrink-0 ${actMeta.textClass}`}>
                                {finding.actionType}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          </div>
          ))}
        </div>
      )}
      {/* Room to lift the open findings up to mid-screen even near the end of the list */}
      {selectedComponent && <div aria-hidden="true" className="h-[40vh]" />}
      </>)}
    </div>
  );
};
