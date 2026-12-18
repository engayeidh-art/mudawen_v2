import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Check } from 'lucide-react';
import { LibraryFindingItem, NotesLibraryData, SpaceType } from '../../types/mudawwin';
import {
  ACTION_TYPE_META,
  SPACE_TYPES,
  getFindingsForComponent,
  getPickerSpaceGroups,
  normalizeSection,
} from '../../data/notesLibraryV5';

interface FieldDetailedEntryPanelProps {
  notesLibrary: NotesLibraryData;
  roomSpaceType: SpaceType;
  /** Show the whole library grouped by space type (projects without rooms / account switch). */
  showAllSpaces?: boolean;
  selectedComponent: string | null;
  justSavedKey: string | null;
  savingPresetKey: string | null;
  onChangeRoomSpaceType: (spaceType: SpaceType) => void;
  onSelectComponent: (component: string | null) => void;
  onInstantSaveFinding: (component: string, finding: LibraryFindingItem, key: string) => void;
}

/**
 * Field-only Detailed Entry (hidden behind a small side button):
 * Lets the field engineer override the room's SpaceType via tap chips (no dropdowns)
 * and browse all components & findings of that SpaceType across all 4 sections.
 */
export const FieldDetailedEntryPanel: React.FC<FieldDetailedEntryPanelProps> = ({
  notesLibrary,
  roomSpaceType,
  showAllSpaces = false,
  selectedComponent,
  justSavedKey,
  savingPresetKey,
  onChangeRoomSpaceType,
  onSelectComponent,
  onInstantSaveFinding,
}) => {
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

  const spaceGroups = useMemo(
    () => getPickerSpaceGroups(notesLibrary, roomSpaceType, showAllSpaces),
    [notesLibrary, roomSpaceType, showAllSpaces]
  );

  const selectedFindings = useMemo(() => {
    if (!selectedComponent) return [] as LibraryFindingItem[];
    return getFindingsForComponent(notesLibrary, selectedComponent);
  }, [notesLibrary, selectedComponent]);

  const componentRowGroups = useMemo(
    () =>
      spaceGroups.map((g) => {
        const rows: string[][] = [];
        for (let i = 0; i < g.components.length; i += cols) {
          rows.push(g.components.slice(i, i + cols));
        }
        return { type: g.type, rows };
      }),
    [spaceGroups, cols]
  );

  return (
    <div className="pt-2.5 border-t border-[#F1F4F6] dark:border-[#1E293B] space-y-3">
      {/* SpaceType Chips (NO <select> dropdowns) — not needed when every space is shown */}
      {!showAllSpaces && (
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] flex items-center gap-1">
          <BookOpen className="w-3.5 h-3.5 text-[#0F5C4D] dark:text-[#34D399]" />
          <span>نوع الفراغ الحالي:</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SPACE_TYPES.map((st) => {
            const active = st === roomSpaceType;
            return (
              <button
                key={st}
                type="button"
                onClick={() => onChangeRoomSpaceType(st)}
                className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                  active
                    ? 'bg-[#0F5C4D] text-white'
                    : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1]'
                }`}
              >
                {st}
              </button>
            );
          })}
        </div>
      </div>
      )}

      {/* All Components Grid for this SpaceType with Inline Findings */}
      <div className="space-y-2">
        {componentRowGroups.map((group) => (
        <div key={group.type} className="space-y-2">
        {showAllSpaces && (
          <div className="pt-1 text-[11px] font-bold text-[#0F5C4D] dark:text-[#34D399]">{group.type}</div>
        )}
        {group.rows.map((row, rowIdx) => {
          const activeInRow = row.find((c) => c === selectedComponent);
          return (
            <div key={`det-row-${group.type}-${rowIdx}`} className="space-y-2">
              <div className={`grid gap-2 ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                {row.map((comp) => {
                  const isSelected = selectedComponent === comp;
                  const count = getFindingsForComponent(notesLibrary, comp).length;
                  return (
                    <button
                      key={comp}
                      type="button"
                      onClick={() => onSelectComponent(isSelected ? null : comp)}
                      className={`min-h-[46px] px-3 py-2 rounded-xl border text-right transition-all active:scale-[0.98] flex items-center justify-between gap-1.5 ${
                        isSelected
                          ? 'bg-[#0F5C4D] border-[#0F5C4D] text-white'
                          : 'bg-[#F8F9FA] dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F5C4D]'
                      }`}
                    >
                      <span className="text-xs font-semibold leading-snug">{comp}</span>
                      <span
                        className={`font-mono text-[10px] shrink-0 ${
                          isSelected ? 'text-white/80' : 'text-[#64748B] dark:text-[#94A3B8]'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {activeInRow && selectedFindings.length > 0 && (
                <div className="rounded-xl border border-[#0F5C4D]/35 bg-[#F0FDF4]/55 dark:bg-[#0D221B]/60 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#0F5C4D] dark:text-[#34D399]">
                    <span>
                      ملاحظات «{activeInRow}» ({selectedFindings.length}) — اضغط للحفظ فوراً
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
                      const itemKey = `${activeInRow}::all::${idx}`;
                      const isJustSaved = justSavedKey === itemKey;
                      const isSavingThis = savingPresetKey === itemKey;
                      const actMeta = ACTION_TYPE_META[finding.actionType];
                      const sec = normalizeSection(finding.section);
                      return (
                        <button
                          key={itemKey}
                          type="button"
                          disabled={Boolean(savingPresetKey)}
                          onClick={() => onInstantSaveFinding(activeInRow, finding, itemKey)}
                          className={`text-right p-2.5 rounded-xl border transition-all active:scale-[0.98] flex items-center justify-between gap-2 ${
                            isJustSaved
                              ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-[#16A34A]/25'
                              : 'border-[#E2E8F0] dark:border-[#243240] bg-white dark:bg-[#131C24] hover:border-[#0F5C4D]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9] leading-snug">
                              {finding.title}
                            </div>
                            <div className="text-[10px] text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                              {sec} · {finding.findingType}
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
    </div>
  );
};
