import { sectionLabel } from '../data/notesLibraryV5';
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, Check, Search, X } from 'lucide-react';
import {
  ActionType,
  DefectItem,
  FindingType,
  LibraryFindingItem,
  NotesLibraryData,
  SectionName,
  SpaceType,
} from '../types/mudawwin';
import {
  ACTION_TYPE_META,
  FloorRoomGroup,
  PICKER_TABS,
  PICKER_TAB_META,
  PickerTab,
  getPickerTab,
  getTabFindings,
  getPickerSpaceGroups,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
  inferSpaceTypeFromRoom,
  normalizeActionType,
  normalizeFindingType,
  normalizeSection,
} from '../data/notesLibraryV5';

export interface DesktopLibrarySelection {
  floor: string;
  room: string;
  component: string;
  section: SectionName;
  actionType: ActionType;
  findingType: FindingType;
  title: string;
  description: string;
  recommendation: string;
  sbcCode: string;
}

interface DesktopLibraryPickerModalProps {
  mode: 'fill-card' | 'new-defect';
  floorRoomTree: FloorRoomGroup[];
  initialFloor: string;
  initialRoom: string;
  roomSpaceTypes?: Record<string, SpaceType>;
  /** Show the whole library grouped by space type (projects without rooms / account switch). */
  showAllSpaces?: boolean;
  notesLibrary: NotesLibraryData;
  targetDefect?: DefectItem | null;
  onApply: (selection: DesktopLibrarySelection) => void;
  onClose: () => void;
}

export const DesktopLibraryPickerModal: React.FC<DesktopLibraryPickerModalProps> = ({
  mode,
  floorRoomTree,
  initialFloor,
  initialRoom,
  roomSpaceTypes,
  showAllSpaces = false,
  notesLibrary,
  targetDefect,
  onApply,
  onClose,
}) => {
  const defaultFloorGroup = useMemo(
    () => floorRoomTree.find((g) => g.floor === initialFloor) || floorRoomTree[0] || null,
    [floorRoomTree, initialFloor]
  );

  const [selectedFloor, setSelectedFloor] = useState<string>(
    defaultFloorGroup?.floor || initialFloor || 'الدور الأرضي'
  );
  const [selectedRoom, setSelectedRoom] = useState<string>(() => {
    if (defaultFloorGroup?.isSingleSpace) return defaultFloorGroup.floor;
    if (defaultFloorGroup?.rooms.includes(initialRoom)) return initialRoom;
    return defaultFloorGroup?.rooms[0] || initialRoom || 'الصالة';
  });

  const [selectedSection, setSelectedSection] = useState<PickerTab>(() =>
    targetDefect
      ? getPickerTab(targetDefect.component || '', getDefectSection(targetDefect))
      : 'تشطيبات'
  );
  const [selectedComponent, setSelectedComponent] = useState<string>(targetDefect?.component || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingSelection, setPendingSelection] = useState<DesktopLibrarySelection | null>(null);

  const activeFloorGroup = useMemo(
    () => floorRoomTree.find((g) => g.floor === selectedFloor) || floorRoomTree[0] || null,
    [floorRoomTree, selectedFloor]
  );

  const activeSpaceType: SpaceType = useMemo(() => {
    const key = `${selectedFloor}::${selectedRoom}`;
    const saved = roomSpaceTypes?.[key];
    if (saved) return saved;
    return inferSpaceTypeFromRoom(selectedFloor, selectedRoom);
  }, [roomSpaceTypes, selectedFloor, selectedRoom]);

  // Components that actually have findings in the selected section & active room spaceType
  const roomComponentsForSection = useMemo(() => {
    const groups = getPickerSpaceGroups(notesLibrary, activeSpaceType, showAllSpaces);
    const list: { component: string; findings: LibraryFindingItem[]; spaceType: SpaceType }[] = [];
    for (const g of groups) {
      for (const comp of g.components) {
        const matching = getTabFindings(notesLibrary, comp, selectedSection);
        if (matching.length > 0) {
          list.push({ component: comp, findings: matching, spaceType: g.type });
        }
      }
    }
    return list;
  }, [notesLibrary, activeSpaceType, selectedSection, showAllSpaces]);

  // Auto-select valid component whenever section or room changes
  useEffect(() => {
    if (roomComponentsForSection.length === 0) {
      setSelectedComponent('');
      return;
    }
    const stillValid = roomComponentsForSection.some((c) => c.component === selectedComponent);
    if (!stillValid) {
      setSelectedComponent(roomComponentsForSection[0].component);
    }
  }, [roomComponentsForSection, selectedComponent]);

  const displayedFindings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const activeEntry = roomComponentsForSection.find((c) => c.component === selectedComponent);
    const baseList = activeEntry
      ? activeEntry.findings.map((item) => ({ component: activeEntry.component, item }))
      : [];

    if (!q) return baseList;

    // When searching, search across the selected component first, then across all components of the section in this room
    const pool = roomComponentsForSection.flatMap((entry) =>
      entry.findings.map((item) => ({ component: entry.component, item }))
    );
    return pool.filter(
      ({ component, item }) =>
        item.title.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q) ||
        (item.recommendation || '').toLowerCase().includes(q) ||
        component.toLowerCase().includes(q) ||
        (item.reference || '').toLowerCase().includes(q)
    );
  }, [roomComponentsForSection, selectedComponent, searchQuery]);

  const handleSelectFloor = (fl: string) => {
    setSelectedFloor(fl);
    const grp = floorRoomTree.find((g) => g.floor === fl);
    if (grp) {
      setSelectedRoom(grp.isSingleSpace ? grp.floor : grp.rooms[0] || grp.floor);
    }
  };

  const handlePickFinding = (component: string, item: LibraryFindingItem) => {
    const selection: DesktopLibrarySelection = {
      floor: selectedFloor,
      room: selectedRoom,
      component,
      section: normalizeSection(item.section),
      actionType: normalizeActionType(item.actionType),
      findingType: normalizeFindingType(item.findingType),
      title: item.title,
      description: item.description || '',
      recommendation: item.recommendation || '',
      sbcCode: item.reference || '',
    };

    if (mode === 'fill-card' && targetDefect) {
      const hasExistingText = Boolean(
        (targetDefect.title || '').trim() ||
          (targetDefect.description || '').trim() ||
          (targetDefect.recommendation || '').trim()
      );
      if (hasExistingText) {
        setPendingSelection(selection);
        return;
      }
    }

    onApply(selection);
  };

  const diffRows = useMemo(() => {
    if (!pendingSelection || !targetDefect) return [];
    return [
      { label: 'العنوان', oldVal: targetDefect.title || '—', newVal: pendingSelection.title || '—' },
      { label: 'القسم', oldVal: sectionLabel(getDefectSection(targetDefect)), newVal: sectionLabel(pendingSelection.section) },
      { label: 'العنصر', oldVal: targetDefect.component || '—', newVal: pendingSelection.component || '—' },
      { label: 'نوع الإجراء', oldVal: getDefectActionType(targetDefect), newVal: pendingSelection.actionType },
      { label: 'نوع الملاحظة', oldVal: getDefectFindingType(targetDefect), newVal: pendingSelection.findingType },
      { label: 'المرجع', oldVal: targetDefect.sbcCode || '—', newVal: pendingSelection.sbcCode || '—' },
      { label: 'الوصف', oldVal: targetDefect.description || '—', newVal: pendingSelection.description || '—' },
      { label: 'التوصية', oldVal: targetDefect.recommendation || '—', newVal: pendingSelection.recommendation || '—' },
    ];
  }, [pendingSelection, targetDefect]);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-4 h-4 text-[#0F5C4D] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-display font-bold text-[#0F172A] truncate">
                {mode === 'new-defect' ? 'ملاحظة جديدة من المكتبة' : 'إضافة من المكتبة'}
              </h3>
              <p className="text-[11px] text-[#64748B] truncate">
                {selectedFloor === selectedRoom ? selectedFloor : `${selectedFloor} › ${selectedRoom}`} · نوع الفراغ:{' '}
                <span className="font-medium text-[#0F5C4D]">{showAllSpaces ? 'كل الفراغات' : activeSpaceType}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F4F6] hover:text-[#0F172A]"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Diff Confirmation View (when target card already has text) */}
        {pendingSelection && targetDefect ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 text-xs text-[#92400E]">
              تحتوي البطاقة الحالية على بيانات مكتوبة مسبقاً. راجع الفروقات قبل الاستبدال (الصور لن تتغير):
            </div>

            <div className="border border-[#E2E8F0] rounded-xl overflow-hidden">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#F8F9FA] border-b border-[#E2E8F0] text-[#475569]">
                    <th className="text-right px-3 py-2 font-semibold w-24">الحقل</th>
                    <th className="text-right px-3 py-2 font-semibold">القديم</th>
                    <th className="w-7 text-center py-2">
                      <ArrowLeft className="w-3.5 h-3.5 mx-auto text-[#94A3B8]" />
                    </th>
                    <th className="text-right px-3 py-2 font-semibold text-[#0F5C4D]">الجديد</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {diffRows.map((row) => {
                    const changed = row.oldVal !== row.newVal;
                    return (
                      <tr key={row.label} className={changed ? 'bg-[#F0FDF4]/40' : ''}>
                        <td className="px-3 py-2 font-semibold text-[#334155] align-top whitespace-nowrap">
                          {row.label}
                        </td>
                        <td className="px-3 py-2 text-[#64748B] align-top whitespace-pre-line">
                          {row.oldVal}
                        </td>
                        <td className="text-center py-2 align-top text-[#94A3B8]">←</td>
                        <td className="px-3 py-2 text-[#0F172A] font-medium align-top whitespace-pre-line">
                          {row.newVal}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingSelection(null)}
                className="px-4 py-2 rounded-xl border border-[#CBD5E1] text-xs font-medium text-[#334155] hover:bg-[#F8F9FA]"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => onApply(pendingSelection)}
                className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold hover:bg-[#0B463B] flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>استبدال</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Step 1: Floor › Room Chips */}
            <div className="space-y-2 pb-3 border-b border-[#E2E8F0]">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-[#64748B] ml-1">الدور:</span>
                {floorRoomTree.map((grp) => {
                  const active = grp.floor === selectedFloor;
                  return (
                    <button
                      key={grp.floor}
                      type="button"
                      onClick={() => handleSelectFloor(grp.floor)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                        active
                          ? 'bg-[#0F172A] text-white'
                          : 'bg-[#F1F4F6] text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      {grp.floor}
                    </button>
                  );
                })}
              </div>

              {activeFloorGroup && !activeFloorGroup.isSingleSpace && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-semibold text-[#64748B] ml-1">الغرفة:</span>
                  {activeFloorGroup.rooms.map((rm) => {
                    const active = rm === selectedRoom;
                    return (
                      <button
                        key={rm}
                        type="button"
                        onClick={() => setSelectedRoom(rm)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                          active
                            ? 'bg-[#0F5C4D] text-white'
                            : 'bg-white border border-[#CBD5E1] text-[#334155] hover:border-[#0F5C4D]'
                        }`}
                      >
                        {rm}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 2: 4 Sections Row */}
            <div className="grid grid-cols-4 gap-2">
              {PICKER_TABS.map((sec) => {
                const active = selectedSection === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => {
                      setSelectedSection(sec);
                      setSearchQuery('');
                    }}
                    className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                      active
                        ? 'bg-[#0F5C4D] text-white border-[#0F5C4D]'
                        : 'bg-[#F8F9FA] text-[#334155] border-[#E2E8F0] hover:border-[#0F5C4D]'
                    }`}
                  >
                    {PICKER_TAB_META[sec].label}
                  </button>
                );
              })}
            </div>

            {/* Step 3: Component Tiles (ONLY components with findings in selected Section & Room SpaceType) */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#64748B]">
                المكوّنات في «{PICKER_TAB_META[selectedSection].label}» ({roomComponentsForSection.length})
              </div>
              {roomComponentsForSection.length === 0 ? (
                <div className="p-3 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] text-xs text-[#64748B] text-center">
                  {showAllSpaces
                    ? `لا توجد ملاحظات مسجّلة في قسم «${PICKER_TAB_META[selectedSection].label}». جرّب قسماً آخر.`
                    : `لا توجد ملاحظات مسجّلة في قسم «${PICKER_TAB_META[selectedSection].label}» لنوع الفراغ «${activeSpaceType}». جرّب قسماً آخر.`}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {roomComponentsForSection.map(({ component, findings, spaceType }, idx) => {
                    const active = component === selectedComponent;
                    const startsGroup =
                      showAllSpaces && (idx === 0 || roomComponentsForSection[idx - 1].spaceType !== spaceType);
                    return (
                      <React.Fragment key={component}>
                      {startsGroup && (
                        <div className="basis-full pt-1 text-[11px] font-bold text-[#0F5C4D]">{spaceType}</div>
                      )}
                      <button
                        key={component}
                        type="button"
                        onClick={() => {
                          setSelectedComponent(component);
                          setSearchQuery('');
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                          active
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#334155] border-[#CBD5E1] hover:border-[#0F5C4D]'
                        }`}
                      >
                        {component}{' '}
                        <span className="font-mono text-[10px] opacity-75">({findings.length})</span>
                      </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 4: Small Search Box + Component Findings Chips */}
            {roomComponentsForSection.length > 0 && (
              <div className="space-y-2.5 pt-2 border-t border-[#E2E8F0]">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ابحث داخل ملاحظات القسم أو المكوّن..."
                    className="w-full pr-8 pl-3 py-1.5 rounded-xl border border-[#CBD5E1] bg-[#F8F9FA] text-xs focus:bg-white focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>

                {displayedFindings.length === 0 ? (
                  <div className="p-4 text-center text-xs text-[#64748B]">
                    لا توجد ملاحظات مطابقة للبحث.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {displayedFindings.map(({ component, item }, idx) => {
                      const act = normalizeActionType(item.actionType);
                      const actMeta = ACTION_TYPE_META[act];
                      const findType = normalizeFindingType(item.findingType);
                      return (
                        <button
                          key={`${component}-${item.title}-${idx}`}
                          type="button"
                          onClick={() => handlePickFinding(component, item)}
                          className="text-right p-3 rounded-xl border border-[#E2E8F0] hover:border-[#0F5C4D] hover:bg-[#F0FDF4]/40 transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#64748B] truncate">
                              {component} · {findType}
                            </span>
                            <span className={`font-semibold shrink-0 ${actMeta.textClass}`}>
                              {actMeta.label}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-[#0F172A] leading-snug">
                            {item.title}
                          </div>
                          {item.description && (
                            <div className="text-[11px] text-[#64748B] line-clamp-2">
                              {item.description}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
