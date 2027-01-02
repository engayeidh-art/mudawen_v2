import { sectionLabel } from '../../data/notesLibraryV5';
import React, { useMemo, useState } from 'react';
import { Check, FolderOpen, ListChecks, X } from 'lucide-react';
import { SECTION_COLORS, normalizeSection } from '../../data/notesLibraryV5';
import { ReuseNote, filterReuseNotes } from '../../lib/clientProjects';
import { useProOpen } from '../../lib/subscription';

export type ReuseTab = 'recorded' | 'past' | null;

interface FieldReuseNotesProps {
  /** Notes already recorded in this report («تم رصدها»). */
  recorded: ReuseNote[];
  /** Notes from the linked client project's earlier reports («سابقة»). */
  past: ReuseNote[];
  pastLabel?: string;
  /** Client projects the report can be linked to (only shown when none is linked yet). */
  projects?: { id: string; name: string }[];
  onLinkProject?: (projectId: string) => void;
  tab: ReuseTab;
  onTab: (tab: ReuseTab) => void;
  onPick: (item: ReuseNote) => void;
  disabled?: boolean;
  justSavedKey?: string | null;
  savingKey?: string | null;
  compact?: boolean;
}

/**
 * Filter chips that sit next to the sections: «تم رصدها» lists the notes already in this report,
 * «سابقة» lists the client project's past notes. One tap records the note again in the current
 * floor/room (same as tapping a library note), so nothing else in the flow changes.
 */
export const FieldReuseNotes: React.FC<FieldReuseNotesProps> = ({
  recorded,
  past: pastNotes,
  pastLabel,
  projects: clientProjects = [],
  onLinkProject,
  tab,
  onTab,
  onPick,
  disabled = false,
  justSavedKey,
  savingKey,
  compact = false,
}) => {
  const [filter, setFilter] = useState('');
  // Client projects come with «محترف»; «تم رصدها» is for everyone
  const proOpen = useProOpen();
  const past = proOpen ? pastNotes : [];
  const projects = proOpen ? clientProjects : [];
  const items = tab === 'recorded' ? recorded : tab === 'past' ? past : [];
  const shown = useMemo(() => filterReuseNotes(items, filter), [items, filter]);

  const showLinkPicker = past.length === 0 && !pastLabel && projects.length > 0 && Boolean(onLinkProject);
  if (recorded.length === 0 && past.length === 0 && !showLinkPicker) return null;

  const chipBase = `shrink-0 inline-flex items-center gap-1 rounded-full border font-semibold whitespace-nowrap transition-colors ${
    compact ? 'h-8 px-2.5 text-[11px]' : 'h-9 px-3 text-xs'
  }`;
  const chipOff =
    'border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B1117] text-[#334155] dark:text-[#CBD5E1]';
  const chipOn = 'border-[#0F5C4D] bg-[#0F5C4D] text-white';

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {recorded.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setFilter('');
              onTab(tab === 'recorded' ? null : 'recorded');
            }}
            className={`${chipBase} ${tab === 'recorded' ? chipOn : chipOff}`}
          >
            <ListChecks className="w-3.5 h-3.5" />
            <span>تم رصدها</span>
            <span className="font-mono tabular-nums opacity-80">{recorded.length}</span>
          </button>
        )}
        {past.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setFilter('');
              onTab(tab === 'past' ? null : 'past');
            }}
            className={`${chipBase} ${tab === 'past' ? chipOn : chipOff}`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>سابقة{pastLabel ? `: ${pastLabel}` : ''}</span>
            <span className="font-mono tabular-nums opacity-80">{past.length}</span>
          </button>
        )}
        {showLinkPicker && (
          <label className={`${chipBase} ${chipOff} relative`}>
            <FolderOpen className="w-3.5 h-3.5" />
            <span>ربط بمشروع عميل</span>
            <select
              value=""
              onChange={(e) => e.target.value && onLinkProject?.(e.target.value)}
              className="absolute inset-0 opacity-0 cursor-pointer"
              aria-label="ربط التقرير بمشروع عميل"
            >
              <option value="">اختر المشروع</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {tab && (
          <button
            type="button"
            onClick={() => onTab(null)}
            className={`${chipBase} ${chipOff}`}
            aria-label="رجوع للأقسام"
          >
            <X className="w-3.5 h-3.5" />
            <span>الأقسام</span>
          </button>
        )}
      </div>

      {tab && (
        <div className="space-y-1.5">
          {items.length > 8 && (
            <input
              type="text"
              inputMode="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="فلترة بحرفين…"
              className="w-full h-9 px-3 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-xs text-[#0F172A] dark:text-[#F1F5F9] focus:outline-none focus:border-[#0F5C4D]"
            />
          )}
          <div
            className={`grid grid-cols-1 gap-1.5 overflow-y-auto overscroll-contain ${
              compact ? 'max-h-[30vh]' : 'max-h-[45vh]'
            }`}
          >
            {shown.length === 0 && (
              <div className="text-[11px] text-center text-[#64748B] py-2">لا توجد نتيجة</div>
            )}
            {shown.map((item) => {
              const sec = normalizeSection(item.finding.section);
              const color = SECTION_COLORS[sec];
              const isJustSaved = justSavedKey === item.key;
              const isSaving = savingKey === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={disabled}
                  onClick={() => onPick(item)}
                  style={isJustSaved ? undefined : { borderRightColor: color.hex, backgroundColor: color.soft }}
                  className={`text-right px-2.5 py-2 rounded-xl border border-r-4 flex items-center justify-between gap-2 active:scale-[0.98] transition-all ${
                    isJustSaved
                      ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-[#16A34A]/25'
                      : 'border-[#E2E8F0] dark:border-[#243240]'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9] leading-snug line-clamp-2">
                      {item.finding.title}
                    </span>
                    <span className="block text-[10px] mt-0.5 text-[#64748B] dark:text-[#94A3B8]">
                      <span className="font-bold" style={{ color: color.hex }}>
                        {sectionLabel(sec)}
                      </span>
                      {item.component ? ` · ${item.component}` : ''}
                      {item.count > 1 ? ` · ×${item.count}` : ''}
                    </span>
                  </span>
                  {isJustSaved ? (
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#16A34A] shrink-0">
                      <Check className="w-4 h-4 stroke-[3]" />
                      <span>تم</span>
                    </span>
                  ) : isSaving ? (
                    <span className="text-[10px] text-[#64748B] shrink-0">...</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
