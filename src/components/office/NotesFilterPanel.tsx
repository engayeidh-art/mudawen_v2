import React, { useMemo } from 'react';
import { Building, CircleCheck, CircleDashed, Layers, PencilLine, Search, Tag, Trash2 } from 'lucide-react';
import { DefectItem, NotesLibraryData } from '../../types/mudawwin';
import {
  PICKER_TABS,
  PICKER_TAB_META,
  PickerTab,
  getAllLibraryComponentNames,
  normalizeArabicSearch,
} from '../../data/notesLibraryV5';
import { defectLocationLabel, defectLocations } from '../../lib/defectLocations';
import { isUnwritten, noteComponent, noteTab, noteTitle } from '../../lib/officeNotes';
import { componentIcon } from '../field/componentIcons';

export type NoteStatus = '' | 'write' | 'pending' | 'approved' | 'trash';
export interface NoteFilters {
  q: string;
  status: NoteStatus;
  tab: PickerTab | '';
  comp: string;
  floor: string;
}
export const NO_FILTERS: NoteFilters = { q: '', status: '', tab: '', comp: '', floor: '' };
export const TAB_CLASS: Record<PickerTab, string> = { تشطيبات: 'c-m', كهرباء: 'c-k', سباكة: 'c-s', أخرى: 'c-o' };

export function passesFilters(n: DefectItem, x: NoteFilters, skip?: 'status' | 'place' | 'floor'): boolean {
  const temp = isUnwritten(n);
  if (skip !== 'status') {
    if (x.status === 'write' && !temp) return false;
    if (x.status === 'pending' && (temp || n.approved)) return false;
    if (x.status === 'approved' && !n.approved) return false;
  }
  if (skip !== 'place') {
    // An item shows all its notes, even one saved under another section
    if (x.comp ? noteComponent(n) !== x.comp : x.tab && noteTab(n) !== x.tab) return false;
  }
  if (skip !== 'floor' && x.floor && !defectLocations(n).some((l) => l.floor === x.floor)) return false;
  if (x.q) {
    const text = normalizeArabicSearch(
      `${noteTitle(n)} ${noteComponent(n)} ${n.description || ''} ${defectLocationLabel(n)}`
    );
    if (!text.includes(normalizeArabicSearch(x.q))) return false;
  }
  return true;
}

export type FilterChip = [label: string, off: Partial<NoteFilters>];
/** The filters in use, each with what turns it off. */
export function filterChips(f: NoteFilters): FilterChip[] {
  const chips: FilterChip[] = [];
  if (f.status === 'write') chips.push(['تحتاج كتابة', { status: '' }]);
  if (f.status === 'pending') chips.push(['بانتظار الاعتماد', { status: '' }]);
  if (f.status === 'approved') chips.push(['معتمدة', { status: '' }]);
  if (f.tab) chips.push([f.comp || PICKER_TAB_META[f.tab].label, { tab: '', comp: '' }]);
  if (f.floor) chips.push([f.floor, { floor: '' }]);
  if (f.q) chips.push([`«${f.q}»`, { q: '' }]);
  return chips;
}

/** Search and filters of the notes, the same beside the photos page and beside the report. */
export const NotesFilterPanel: React.FC<{
  notes: DefectItem[];
  library: NotesLibraryData;
  value: NoteFilters;
  onChange: (patch: Partial<NoteFilters>) => void;
  trashCount: number;
  /** Goes under the search. */
  children?: React.ReactNode;
}> = ({ notes, library, value: f, onChange, trashCount, children }) => {
  const count = (fn: (n: DefectItem) => boolean, skip: 'status' | 'floor') =>
    notes.filter((n) => fn(n) && passesFilters(n, f, skip)).length;
  const comps = useMemo(() => {
    const m = new Map<string, { tab: PickerTab; n: number }>();
    notes.forEach((n) => {
      const c = noteComponent(n);
      if (!c) return;
      const cur = m.get(c);
      if (cur) cur.n += 1;
      else m.set(c, { tab: noteTab(n), n: 1 });
    });
    const order = getAllLibraryComponentNames(library);
    const rank = (c: string) => (order.indexOf(c) < 0 ? 999 : order.indexOf(c));
    return [...m.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  }, [notes, library]);
  const floors = useMemo(() => {
    const seen: string[] = [];
    notes.forEach((n) => defectLocations(n).forEach((l) => l.floor && !seen.includes(l.floor) && seen.push(l.floor)));
    return seen;
  }, [notes]);

  const status = (s: NoteStatus, label: string, n: number, Icon: typeof Layers) => (
    <button type="button" className="f" aria-pressed={f.status === s} onClick={() => onChange({ status: s })}>
      <Icon className="i" aria-hidden="true" />
      {label}
      <span>{n}</span>
    </button>
  );
  return (
    <>
      <div className="sr">
        <Search className="i" aria-hidden="true" />
        <input
          type="search"
          value={f.q}
          placeholder="ابحث في الملاحظات"
          aria-label="بحث في الملاحظات"
          onChange={(e) => onChange({ q: e.target.value })}
        />
      </div>
      {children}
      <h2>الحالة</h2>
      {status('', 'الكل', count(() => true, 'status'), Layers)}
      {status('write', 'تحتاج كتابة', count(isUnwritten, 'status'), PencilLine)}
      {status('pending', 'بانتظار الاعتماد', count((n) => !isUnwritten(n) && !n.approved, 'status'), CircleDashed)}
      {status('approved', 'معتمدة', count((n) => Boolean(n.approved), 'status'), CircleCheck)}
      {trashCount > 0 && status('trash', 'المحذوفة', trashCount, Trash2)}
      <h2>القسم والبند</h2>
      <div className="tabs" role="group" aria-label="القسم">
        {PICKER_TABS.map((t) => (
          <button
            key={t}
            type="button"
            className={TAB_CLASS[t]}
            aria-pressed={f.tab === t}
            onClick={() => onChange({ tab: f.tab === t ? '' : t, comp: '' })}
          >
            {PICKER_TAB_META[t].label}
          </button>
        ))}
      </div>
      <div className="tl">
        {comps
          .filter(([, v]) => !f.tab || v.tab === f.tab)
          .map(([c, v]) => {
            const Icon = c ? componentIcon(c) : Tag;
            return (
              <button
                key={c}
                type="button"
                className={TAB_CLASS[v.tab]}
                aria-pressed={f.comp === c}
                onClick={() => onChange(f.comp === c ? { comp: '' } : { tab: v.tab, comp: c })}
              >
                <Icon className="i" aria-hidden="true" />
                <span>{c}</span>
                <em>{v.n}</em>
              </button>
            );
          })}
      </div>
      <h2>الدور</h2>
      {floors.map((fl) => (
        <button
          key={fl}
          type="button"
          className="f"
          aria-pressed={f.floor === fl}
          onClick={() => onChange({ floor: f.floor === fl ? '' : fl })}
        >
          <Building className="i" aria-hidden="true" />
          {fl}
          <span>{count((n) => defectLocations(n).some((l) => l.floor === fl), 'floor')}</span>
        </button>
      ))}
    </>
  );
};
