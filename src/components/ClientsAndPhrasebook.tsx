import { sectionLabel } from '../data/notesLibraryV5';
import React, { useMemo, useState } from 'react';
import { BookOpen, CalendarClock, Check, Plus, Save, Search, Trash2, Users, X } from 'lucide-react';
import {
  ActionType,
  ClientRecord,
  FindingType,
  InspectionReport,
  NotesLibraryData,
  PhrasebookTemplate,
  SectionName,
  SpaceType,
  Workspace,
} from '../types/mudawwin';
import { SAUDI_CITIES } from '../data/sbcCatalog';
import {
  ACTION_TYPES,
  ACTION_TYPE_META,
  FINDING_TYPES,
  SECTIONS,
  SPACE_TYPES,
  flattenLibraryToTemplates,
  getComponentsForSpaceType,
  normalizeActionType,
  normalizeFindingType,
  normalizeSection,
} from '../data/notesLibraryV5';
import {
  addCustomPhrasebookTemplate,
  deleteClientRecord,
  deleteCustomPhrasebookTemplate,
  saveClientRecord,
  updateCustomPhrasebookTemplate,
} from '../lib/mudawwinService';

interface ClientsViewProps {
  workspace: Workspace;
  clients: ClientRecord[];
  reports: InspectionReport[];
  onOpenReport: (reportId: string) => void;
  onToast: (msg: string) => void;
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  workspace,
  clients,
  reports,
  onOpenReport,
  onToast,
}) => {
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<ClientRecord | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState(SAUDI_CITIES[0]);
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const openModal = (client?: ClientRecord) => {
    if (client) {
      setEditing(client);
      setName(client.name);
      setPhone(client.phone || '');
      setEmail(client.email || '');
      setCity(client.city || SAUDI_CITIES[0]);
      setNextFollowUpDate(client.nextFollowUpDate || '');
      setNotes(client.notes || '');
    } else {
      setEditing(null);
      setName('');
      setPhone('05');
      setEmail('');
      setCity(SAUDI_CITIES[0]);
      setNextFollowUpDate('');
      setNotes('');
    }
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return;
    setSaving(true);
    try {
      await saveClientRecord(
        workspace.id,
        { name: name.trim(), phone: phone.trim(), email: email.trim(), city, nextFollowUpDate, notes: notes.trim() },
        editing?.id
      );
      setShowModal(false);
      onToast(editing ? 'تم تحديث بيانات العميل' : 'تمت إضافة العميل بنجاح');
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').includes(q) ||
        (c.city || '').toLowerCase().includes(q)
    );
  }, [clients, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#0F172A]">العملاء وزيارات المتابعة</h1>
          <p className="text-sm text-[#475569] mt-1">متابعة ملفات العملاء، التقارير المرتبطة، ومواعيد إعادة الفحص.</p>
        </div>
        <button
          type="button"
          onClick={() => openModal()}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة عميل</span>
        </button>
      </div>

      <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
          <span className="text-xs font-medium text-[#64748B]">إجمالي العملاء: <strong className="font-mono text-[#0F172A]">{clients.length}</strong></span>
          <div className="relative w-72">
            <Search className="w-4 h-4 text-[#94A3B8] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم العميل أو الجوال..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-xs focus:bg-white focus:outline-none focus:border-[#0F5C4D]"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-14 text-center">
            <Users className="w-8 h-8 text-[#CBD5E1] mx-auto mb-3" />
            <p className="text-sm font-semibold text-[#0F172A]">لا يوجد عملاء مسجلون بعد</p>
            <p className="text-xs text-[#64748B] mt-1 mb-5">سجّل عملاءك لربط تقاريرهم وجدولة زيارات المتابعة بسهولة.</p>
            <button
              type="button"
              onClick={() => openModal()}
              className="px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium"
            >
              + إضافة أول عميل
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {filtered.map((c) => {
              const linked = reports.filter(
                (r) => r.clientId === c.id || (r.clientName && r.clientName.trim() === c.name.trim())
              );
              return (
                <div key={c.id} className="p-5 hover:bg-[#F8F9FA] flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#0F172A]">{c.name}</span>
                      <span className="text-xs text-[#64748B]">· {c.city || '—'}</span>
                    </div>
                    <div className="text-xs text-[#475569] flex flex-wrap items-center gap-3">
                      {c.phone && <span dir="ltr" className="font-mono">{c.phone}</span>}
                      {c.nextFollowUpDate && (
                        <span className="text-[#B45309] inline-flex items-center gap-1">
                          <CalendarClock className="w-3.5 h-3.5" />
                          <span>متابعة: {c.nextFollowUpDate}</span>
                        </span>
                      )}
                    </div>
                    {c.notes && <p className="text-xs text-[#64748B] max-w-xl">{c.notes}</p>}
                  </div>

                  <div className="flex items-center gap-3">
                    {linked.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onOpenReport(linked[0].id)}
                        className="text-xs font-medium text-[#0F5C4D] hover:underline"
                      >
                        فتح التقرير ({linked.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openModal(c)}
                      className="px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#334155] hover:bg-[#F1F4F6]"
                    >
                      تعديل
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteClientRecord(workspace.id, c.id);
                        onToast('تم حذف العميل');
                      }}
                      className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                      title="حذف"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-display font-bold text-[#0F172A]">
                {editing ? 'تعديل بيانات العميل' : 'إضافة عميل جديد'}
              </h3>
              <button type="button" onClick={() => setShowModal(false)} className="p-1.5 rounded-lg hover:bg-[#F1F4F6]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">اسم العميل *</label>
                <input
                  required
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">رقم الجوال</label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">المدينة</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm bg-white focus:outline-none focus:border-[#0F5C4D]"
                  >
                    {SAUDI_CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">البريد الإلكتروني</label>
                  <input
                    type="email"
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm text-left focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">موعد زيارة المتابعة</label>
                  <input
                    type="date"
                    dir="ltr"
                    value={nextFollowUpDate}
                    onChange={(e) => setNextFollowUpDate(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">ملاحظات</label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:outline-none focus:border-[#0F5C4D]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 rounded-xl border border-[#E2E8F0] text-xs">
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
                >
                  {saving ? 'جاري الحفظ...' : 'حفظ العميل'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

interface PhrasebookViewProps {
  workspace: Workspace;
  customTemplates: PhrasebookTemplate[];
  notesLibrary: NotesLibraryData;
  onToast: (msg: string) => void;
}

export const PhrasebookView: React.FC<PhrasebookViewProps> = ({
  workspace,
  customTemplates,
  notesLibrary,
  onToast,
}) => {
  const [spaceFilter, setSpaceFilter] = useState<'all' | SpaceType>('all');
  const [componentFilter, setComponentFilter] = useState<string>('all');
  const [sectionFilter, setSectionFilter] = useState<'all' | SectionName>('all');
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);

  const allComponentNames = useMemo(
    () => notesLibrary.components.map((c) => c.component),
    [notesLibrary]
  );

  const visibleComponents = useMemo(() => {
    if (spaceFilter === 'all') return allComponentNames;
    return getComponentsForSpaceType(notesLibrary, spaceFilter);
  }, [notesLibrary, spaceFilter, allComponentNames]);

  // Add custom template form state
  const [componentName, setComponentName] = useState<string>(allComponentNames[0] || 'الجدران والدهانات');
  const [section, setSection] = useState<SectionName>('تشطيبات');
  const [actionType, setActionType] = useState<ActionType>('لازم');
  const [findingType, setFindingType] = useState<FindingType>('عيب');
  const [title, setTitle] = useState('');
  const [sbcCode, setSbcCode] = useState('');
  const [description, setDescription] = useState('');
  const [recommendation, setRecommendation] = useState('');

  const libraryTemplates = useMemo(() => flattenLibraryToTemplates(notesLibrary), [notesLibrary]);

  // Field-added custom notes waiting for engineer review/completion (isCustom === true)
  const fieldCustomTemplates = useMemo(
    () =>
      customTemplates
        .filter((t) => Boolean(t.isCustom))
        .map((t) => ({
          ...t,
          section: normalizeSection(t.section || t.category),
          actionType: normalizeActionType(t.actionType, t.severity),
          findingType: normalizeFindingType(t.findingType),
        })),
    [customTemplates]
  );

  // Group field custom notes by Section -> Component
  const groupedFieldCustomTemplates = useMemo(() => {
    const bySection = new Map<SectionName, Map<string, PhrasebookTemplate[]>>();
    for (const item of fieldCustomTemplates) {
      const sec = normalizeSection(item.section || item.category);
      const comp = (item.component || '').trim() || 'عام';
      if (!bySection.has(sec)) bySection.set(sec, new Map());
      const compMap = bySection.get(sec)!;
      if (!compMap.has(comp)) compMap.set(comp, []);
      compMap.get(comp)!.push(item);
    }
    return Array.from(bySection.entries()).map(([sec, compMap]) => ({
      section: sec,
      components: Array.from(compMap.entries()).map(([component, list]) => ({
        component,
        list,
      })),
    }));
  }, [fieldCustomTemplates]);

  // Draft edits per field custom note ID
  const [fieldDrafts, setFieldDrafts] = useState<
    Record<
      string,
      {
        title: string;
        description: string;
        recommendation: string;
        actionType: ActionType;
        findingType: FindingType;
        sbcCode: string;
      }
    >
  >({});
  const [savingFieldId, setSavingFieldId] = useState<string | null>(null);

  const getFieldDraft = (item: PhrasebookTemplate) => {
    const existing = fieldDrafts[item.id];
    if (existing) return existing;
    return {
      title: item.title || '',
      description: item.description || '',
      recommendation: item.recommendation || '',
      actionType: normalizeActionType(item.actionType, item.severity),
      findingType: normalizeFindingType(item.findingType),
      sbcCode: item.sbcCode || '',
    };
  };

  const updateFieldDraft = (
    item: PhrasebookTemplate,
    patch: Partial<{
      title: string;
      description: string;
      recommendation: string;
      actionType: ActionType;
      findingType: FindingType;
      sbcCode: string;
    }>
  ) => {
    setFieldDrafts((prev) => ({
      ...prev,
      [item.id]: { ...getFieldDraft(item), ...patch },
    }));
  };

  const handleSaveFieldCustomTemplate = async (item: PhrasebookTemplate) => {
    const draft = getFieldDraft(item);
    const trimmedTitle = draft.title.trim() || item.title;
    const trimmedDesc = draft.description.trim();
    const trimmedRec = draft.recommendation.trim();
    const isCompleted = Boolean(trimmedDesc && trimmedRec && draft.actionType);
    setSavingFieldId(item.id);
    try {
      await updateCustomPhrasebookTemplate(workspace.id, item.id, {
        title: trimmedTitle,
        description: trimmedDesc,
        recommendation: trimmedRec,
        actionType: draft.actionType,
        findingType: draft.findingType,
        sbcCode: draft.sbcCode.trim(),
        isCustom: !isCompleted,
      });
      setFieldDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      onToast(
        isCompleted
          ? 'تم استكمال الملاحظة ونقلها إلى القاموس الدائم'
          : 'تم حفظ التعديلات — أكمل الوصف والتوصية لنقلها إلى القاموس الدائم'
      );
    } finally {
      setSavingFieldId(null);
    }
  };

  const regularCustomCount = useMemo(
    () => customTemplates.filter((t) => !t.isCustom).length,
    [customTemplates]
  );

  const items = useMemo(() => {
    const normalizedCustom = customTemplates
      .filter((t) => !t.isCustom)
      .map((t) => ({
        ...t,
        section: normalizeSection(t.section || t.category),
        actionType: normalizeActionType(t.actionType, t.severity),
        findingType: normalizeFindingType(t.findingType),
      }));
    const all = [...normalizedCustom, ...libraryTemplates];
    const q = search.trim().toLowerCase();
    const allowedComponents = spaceFilter === 'all' ? null : new Set(visibleComponents);

    return all.filter((i) => {
      if (allowedComponents && i.component && !allowedComponents.has(i.component)) return false;
      if (componentFilter !== 'all' && i.component !== componentFilter) return false;
      if (sectionFilter !== 'all' && normalizeSection(i.section || i.category) !== sectionFilter) return false;
      if (!q) return true;
      return (
        i.title.toLowerCase().includes(q) ||
        (i.description || '').toLowerCase().includes(q) ||
        (i.component || '').toLowerCase().includes(q) ||
        (i.recommendation || '').toLowerCase().includes(q)
      );
    });
  }, [customTemplates, libraryTemplates, spaceFilter, visibleComponents, componentFilter, sectionFilter, search]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await addCustomPhrasebookTemplate(workspace.id, {
      component: componentName,
      section,
      actionType,
      findingType,
      title,
      description,
      sbcCode,
      recommendation,
    });
    setTitle('');
    setDescription('');
    setRecommendation('');
    setSbcCode('');
    setShowAdd(false);
    onToast('تم حفظ الملاحظة في قاموس المكتب');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#0F172A]">قاموس الملاحظات</h1>
          <p className="text-sm text-[#475569] mt-1">
            المكتبة الهندسية المصنّفة حسب نوع الفراغ والمكوّن والأقسام الأربعة، جاهزة للإدراج الفوري في المكتب والميدان.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة ملاحظة مخصصة</span>
        </button>
      </div>

      {showAdd && (
        <form onSubmit={handleAdd} className="bg-white border border-[#0F5C4D]/30 rounded-2xl p-6 space-y-4">
          <div className="text-sm font-display font-semibold text-[#0F172A]">إضافة ملاحظة خاصة بمساحة العمل</div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">المكوّن</label>
              <select
                value={componentName}
                onChange={(e) => setComponentName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white"
              >
                {allComponentNames.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">القسم</label>
              <select
                value={section}
                onChange={(e) => setSection(e.target.value as SectionName)}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white"
              >
                {SECTIONS.map((s) => (
                  <option key={s} value={s}>{sectionLabel(s)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">نوع الإجراء</label>
              <select
                value={actionType}
                onChange={(e) => setActionType(e.target.value as ActionType)}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white"
              >
                {ACTION_TYPES.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">نوع الملاحظة</label>
              <select
                value={findingType}
                onChange={(e) => setFindingType(e.target.value as FindingType)}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white"
              >
                {FINDING_TYPES.map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#334155] mb-1">عنوان الملاحظة *</label>
              <input
                required
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">المرجع (اختياري)</label>
              <input
                type="text"
                dir="ltr"
                placeholder="مثال: SBC 1101"
                value={sbcCode}
                onChange={(e) => setSbcCode(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">الوصف الهندسي</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">التوصية</label>
              <textarea
                rows={3}
                value={recommendation}
                onChange={(e) => setRecommendation(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 rounded-xl border border-[#E2E8F0] text-xs">
              إلغاء
            </button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium">
              حفظ في القاموس
            </button>
          </div>
        </form>
      )}

      {/* Section: Field-Added Custom Notes (إضافاتي من الميدان) */}
      {fieldCustomTemplates.length > 0 && (
        <section className="bg-white border-2 border-[#9333EA]/40 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#F3E8FF]">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-display font-bold text-[#0F172A]">إضافاتي من الميدان</h2>
                <span className="px-2 py-0.5 rounded-md bg-[#F3E8FF] border border-[#D8B4FE] text-[#7E22CE] text-xs font-mono font-bold">
                  {fieldCustomTemplates.length}
                </span>
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                ملاحظات أُضيفت يدوياً أثناء الفحص الميداني. أكمل الوصف والتوصية ونوع الإجراء لتنتقل تلقائياً إلى القاموس الدائم.
              </p>
            </div>
          </div>

          <div className="space-y-5">
            {groupedFieldCustomTemplates.map((secGroup) => (
              <div key={secGroup.section} className="space-y-3">
                <div className="text-xs font-bold text-[#7E22CE] bg-[#FAF5FF] border border-[#E9D5FF] rounded-lg px-3 py-1.5 inline-block">
                  القسم: {sectionLabel(secGroup.section)}
                </div>

                <div className="space-y-4">
                  {secGroup.components.map((compGroup) => (
                    <div key={`${secGroup.section}:${compGroup.component}`} className="space-y-2.5">
                      <div className="text-xs font-semibold text-[#334155] flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-[#9333EA]" />
                        <span>المكوّن: {compGroup.component}</span>
                        <span className="text-[#94A3B8] font-mono">({compGroup.list.length})</span>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        {compGroup.list.map((item) => {
                          const draft = getFieldDraft(item);
                          const readyToPromote = Boolean(
                            draft.description.trim() && draft.recommendation.trim() && draft.actionType
                          );
                          return (
                            <div
                              key={item.id}
                              className="rounded-xl border-2 border-[#9333EA]/50 bg-[#FFFFFF] p-4 space-y-3"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5 mb-1">
                                    <span className="px-2 py-0.5 rounded bg-[#F3E8FF] text-[#7E22CE] text-[10.5px] font-bold">
                                      جديدة
                                    </span>
                                    <span className="text-[11px] text-[#64748B]">
                                      {sectionLabel(secGroup.section)} · {compGroup.component}
                                    </span>
                                  </div>
                                  <input
                                    type="text"
                                    value={draft.title}
                                    onChange={(e) => updateFieldDraft(item, { title: e.target.value })}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-sm font-semibold text-[#0F172A] focus:outline-none focus:border-[#9333EA]"
                                    placeholder="عنوان الملاحظة"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await deleteCustomPhrasebookTemplate(workspace.id, item.id);
                                    onToast('تم حذف الملاحظة الميدانية');
                                  }}
                                  className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626] shrink-0"
                                  title="حذف"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>

                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[11px] font-medium text-[#475569] mb-1">نوع الإجراء</label>
                                  <select
                                    value={draft.actionType}
                                    onChange={(e) =>
                                      updateFieldDraft(item, { actionType: e.target.value as ActionType })
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs bg-white focus:outline-none focus:border-[#9333EA]"
                                  >
                                    {ACTION_TYPES.map((a) => (
                                      <option key={a} value={a}>{a}</option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[11px] font-medium text-[#475569] mb-1">نوع الملاحظة</label>
                                  <select
                                    value={draft.findingType}
                                    onChange={(e) =>
                                      updateFieldDraft(item, { findingType: e.target.value as FindingType })
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs bg-white focus:outline-none focus:border-[#9333EA]"
                                  >
                                    {FINDING_TYPES.map((f) => (
                                      <option key={f} value={f}>{f}</option>
                                    ))}
                                  </select>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[11px] font-medium text-[#475569] mb-1">الوصف الهندسي</label>
                                  <textarea
                                    rows={2}
                                    value={draft.description}
                                    onChange={(e) => updateFieldDraft(item, { description: e.target.value })}
                                    placeholder="اكتب الوصف الهندسي..."
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs focus:outline-none focus:border-[#9333EA]"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-medium text-[#475569] mb-1">التوصية</label>
                                  <textarea
                                    rows={2}
                                    value={draft.recommendation}
                                    onChange={(e) => updateFieldDraft(item, { recommendation: e.target.value })}
                                    placeholder="اكتب التوصية..."
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs focus:outline-none focus:border-[#9333EA]"
                                  />
                                </div>
                              </div>

                              <div className="flex items-center justify-between gap-2 pt-1">
                                <span className="text-[11px] text-[#64748B]">
                                  {readyToPromote ? (
                                    <span className="text-[#15803D] font-medium inline-flex items-center gap-1">
                                      <Check className="w-3.5 h-3.5" />
                                      جاهزة للنقل للقاموس الدائم عند الحفظ
                                    </span>
                                  ) : (
                                    'أكمل الوصف والتوصية لتحويلها لعبارة دائمة'
                                  )}
                                </span>
                                <button
                                  type="button"
                                  disabled={savingFieldId === item.id}
                                  onClick={() => handleSaveFieldCustomTemplate(item)}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] disabled:opacity-60 whitespace-nowrap"
                                >
                                  <Save className="w-3.5 h-3.5" />
                                  <span>{savingFieldId === item.id ? 'جاري الحفظ...' : 'حفظ'}</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Hierarchy Filter Bar: Space Type -> Component -> Section + Search */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => {
                setSpaceFilter('all');
                setComponentFilter('all');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                spaceFilter === 'all' ? 'bg-[#0F172A] text-white' : 'bg-[#F1F4F6] text-[#475569]'
              }`}
            >
              جميع الفراغات ({libraryTemplates.length + regularCustomCount})
            </button>
            {SPACE_TYPES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setSpaceFilter(st);
                  setComponentFilter('all');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                  spaceFilter === st ? 'bg-[#0F172A] text-white' : 'bg-[#F1F4F6] text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[#94A3B8] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث في الملاحظات أو المكونات..."
              className="w-full pr-9 pl-3 py-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-xs focus:bg-white focus:outline-none focus:border-[#0F5C4D]"
            />
          </div>
        </div>

        {/* Components Row */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-t border-[#F1F4F6] pt-2.5">
          <span className="text-[11px] font-medium text-[#64748B] shrink-0">المكوّن:</span>
          <button
            type="button"
            onClick={() => setComponentFilter('all')}
            className={`px-2.5 py-1 rounded-lg text-xs whitespace-nowrap ${
              componentFilter === 'all' ? 'bg-[#0F5C4D] text-white font-medium' : 'bg-[#F8F9FA] text-[#475569] border border-[#E2E8F0]'
            }`}
          >
            الكل
          </button>
          {visibleComponents.map((comp) => (
            <button
              key={comp}
              type="button"
              onClick={() => setComponentFilter(comp)}
              className={`px-2.5 py-1 rounded-lg text-xs whitespace-nowrap ${
                componentFilter === comp ? 'bg-[#0F5C4D] text-white font-medium' : 'bg-[#F8F9FA] text-[#334155] border border-[#E2E8F0] hover:bg-[#F1F4F6]'
              }`}
            >
              {comp}
            </button>
          ))}
        </div>

        {/* 4 Sections Filter Row */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[#F1F4F6] pt-2.5">
          <span className="text-[11px] font-medium text-[#64748B] shrink-0">القسم:</span>
          <button
            type="button"
            onClick={() => setSectionFilter('all')}
            className={`px-2.5 py-1 rounded-lg text-xs whitespace-nowrap ${
              sectionFilter === 'all' ? 'bg-[#0F172A] text-white font-medium' : 'text-[#475569] hover:bg-[#F1F4F6]'
            }`}
          >
            كل الأقسام
          </button>
          {SECTIONS.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => setSectionFilter(sec)}
              className={`px-2.5 py-1 rounded-lg text-xs whitespace-nowrap ${
                sectionFilter === sec ? 'bg-[#0F172A] text-white font-medium' : 'text-[#475569] hover:bg-[#F1F4F6]'
              }`}
            >
              {sectionLabel(sec)}
            </button>
          ))}
        </div>
      </div>

      <div className="text-xs text-[#64748B]">
        النتائج المعروضة: <strong className="font-mono text-[#0F172A]">{items.length}</strong> ملاحظة
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {items.map((item) => {
          const sec = normalizeSection(item.section || item.category);
          const act = normalizeActionType(item.actionType, item.severity);
          const findType = normalizeFindingType(item.findingType);
          const actMeta = ACTION_TYPE_META[act];
          return (
            <div key={item.id} className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="text-[#64748B] flex items-center flex-wrap gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-[#0F5C4D]" />
                    {item.component && (
                      <>
                        <span className="font-semibold text-[#0F172A]">{item.component}</span>
                        <span>·</span>
                      </>
                    )}
                    <span>{sectionLabel(sec)}</span>
                    {item.sbcCode && (
                      <>
                        <span>·</span>
                        <span className="font-mono text-[#0F172A]">{item.sbcCode}</span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#F1F4F6] text-[#334155] font-medium">
                      {findType}
                    </span>
                    <span className={`text-[11px] px-2 py-0.5 rounded-md border font-semibold ${actMeta.bgClass} ${actMeta.textClass} ${actMeta.borderClass}`}>
                      {act}
                    </span>
                  </div>
                </div>
                <h3 className="text-sm font-display font-semibold text-[#0F172A]">{item.title}</h3>
                {item.description && <p className="text-xs text-[#475569] leading-relaxed">{item.description}</p>}
                {item.recommendation && (
                  <div className="pt-2 border-t border-[#F1F4F6] text-xs text-[#334155]">
                    <span className="font-semibold text-[#0F5C4D]">التوصية: </span>
                    {item.recommendation}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between text-[11px] text-[#64748B] pt-1">
                <span>{item.isBuiltIn ? 'قاموس الملاحظات الأساسي' : 'ملاحظة مخصصة'}</span>
                {!item.isBuiltIn && (
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteCustomPhrasebookTemplate(workspace.id, item.id);
                      onToast('تم حذف الملاحظة المخصصة');
                    }}
                    className="text-[#DC2626] hover:underline"
                  >
                    حذف
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
