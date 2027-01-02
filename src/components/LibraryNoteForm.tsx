import React, { useState } from 'react';
import {
  ACTION_TYPES,
  FINDING_TYPES,
  SECTIONS,
  normalizeActionType,
  normalizeFindingType,
  normalizeSection,
  sectionLabel,
} from '../data/notesLibraryV5';
import { ActionType, FindingType, PhrasebookTemplate, SectionName } from '../types/mudawwin';

export interface LibraryNoteValues {
  component: string;
  section: SectionName;
  actionType: ActionType;
  findingType: FindingType;
  title: string;
  shortTitle: string;
  description: string;
  recommendation: string;
  sbcCode: string;
}

interface LibraryNoteFormProps {
  /** The note being edited; none for a new one. */
  note?: PhrasebookTemplate;
  heading: string;
  components: string[];
  /** A library note stays under its item and section. */
  fixedPlace?: boolean;
  saveLabel: string;
  onSave: (values: LibraryNoteValues) => Promise<void>;
  onCancel: () => void;
}

const FIELD = 'w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white focus:outline-none focus:border-[#0F5C4D]';
const LABEL = 'block text-xs font-medium text-[#334155] mb-1';

export const LibraryNoteForm: React.FC<LibraryNoteFormProps> = ({
  note,
  heading,
  components,
  fixedPlace,
  saveLabel,
  onSave,
  onCancel,
}) => {
  const [v, setV] = useState<LibraryNoteValues>({
    component: note?.component || components[0] || '',
    section: normalizeSection(note?.section || note?.category),
    actionType: normalizeActionType(note?.actionType, note?.severity),
    findingType: normalizeFindingType(note?.findingType),
    title: note?.title || '',
    shortTitle: note?.shortTitle || '',
    description: note?.description || '',
    recommendation: note?.recommendation || '',
    sbcCode: note?.sbcCode || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<LibraryNoteValues>) => setV((prev) => ({ ...prev, ...patch }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.title.trim() || saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave(v);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ');
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="bg-white border border-[#0F5C4D]/40 rounded-2xl p-5 space-y-4 md:col-span-2">
      <div className="text-sm font-display font-semibold text-[#0F172A]">{heading}</div>
      <div className={`grid grid-cols-2 gap-3 ${fixedPlace ? '' : 'md:grid-cols-4'}`}>
        {!fixedPlace && (
          <>
            <label>
              <span className={LABEL}>المكوّن</span>
              <select value={v.component} onChange={(e) => set({ component: e.target.value })} className={FIELD}>
                {(components.includes(v.component) ? components : [v.component, ...components]).map((c) => (
                  <option key={c} value={c}>{c || 'عام'}</option>
                ))}
              </select>
            </label>
            <label>
              <span className={LABEL}>القسم</span>
              <select value={v.section} onChange={(e) => set({ section: e.target.value as SectionName })} className={FIELD}>
                {SECTIONS.map((s) => (
                  <option key={s} value={s}>{sectionLabel(s)}</option>
                ))}
              </select>
            </label>
          </>
        )}
        <label>
          <span className={LABEL}>نوع الإجراء</span>
          <select value={v.actionType} onChange={(e) => set({ actionType: e.target.value as ActionType })} className={FIELD}>
            {ACTION_TYPES.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </label>
        <label>
          <span className={LABEL}>نوع الملاحظة</span>
          <select value={v.findingType} onChange={(e) => set({ findingType: e.target.value as FindingType })} className={FIELD}>
            {FINDING_TYPES.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <label className="md:col-span-2">
          <span className={LABEL}>عنوان الملاحظة في التقرير *</span>
          <input required type="text" maxLength={180} value={v.title} onChange={(e) => set({ title: e.target.value })} className={FIELD} />
        </label>
        <label>
          <span className={LABEL}>الاسم على الزر (اختياري)</span>
          <input type="text" maxLength={40} value={v.shortTitle} onChange={(e) => set({ shortTitle: e.target.value })} className={FIELD} />
        </label>
        <label>
          <span className={LABEL}>المرجع (اختياري)</span>
          <input
            type="text"
            dir="ltr"
            maxLength={60}
            placeholder="SBC 1101"
            value={v.sbcCode}
            onChange={(e) => set({ sbcCode: e.target.value })}
            className={`${FIELD} font-mono text-left`}
          />
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label>
          <span className={LABEL}>الوصف الهندسي</span>
          <textarea rows={4} maxLength={1500} value={v.description} onChange={(e) => set({ description: e.target.value })} className={`${FIELD} leading-relaxed`} />
        </label>
        <label>
          <span className={LABEL}>التوصية</span>
          <textarea rows={4} maxLength={1500} value={v.recommendation} onChange={(e) => set({ recommendation: e.target.value })} className={`${FIELD} leading-relaxed`} />
        </label>
      </div>

      <div className="flex items-center justify-end gap-2">
        {error && <span className="text-xs text-[#DC2626] ml-auto">{error}</span>}
        <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl border border-[#E2E8F0] text-xs">
          إلغاء
        </button>
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] disabled:opacity-50"
        >
          {saving ? 'جاري الحفظ...' : saveLabel}
        </button>
      </div>
    </form>
  );
};
