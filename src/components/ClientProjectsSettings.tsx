import React, { useEffect, useRef, useState } from 'react';
import { Building2, FileSpreadsheet, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { ClientProject, NotesLibraryData } from '../types/mudawwin';
import {
  MAX_PROJECT_FINDINGS,
  deleteClientProject,
  parseClientProjectExcel,
  saveClientProject,
  subscribeClientProjects,
} from '../lib/clientProjects';

interface ClientProjectsSettingsProps {
  uid: string;
  notesLibrary: NotesLibraryData;
  onToast: (msg: string) => void;
}

/**
 * «مشاريع العملاء» inside الإعدادات ← تخصيص: a project name + an Excel of notes seen in its
 * earlier reports. While recording a report linked to the project, those notes show among the ready ones.
 */
export const ClientProjectsSettings: React.FC<ClientProjectsSettingsProps> = ({
  uid,
  notesLibrary,
  onToast,
}) => {
  const [projects, setProjects] = useState<ClientProject[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const newFileRef = useRef<HTMLInputElement>(null);
  const replaceFileRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<ClientProject | null>(null);

  useEffect(() => subscribeClientProjects(uid, setProjects), [uid]);

  const importFile = async (file: File, target: { id?: string; name: string }) => {
    setBusy(target.id || 'new');
    try {
      const findings = await parseClientProjectExcel(file, notesLibrary);
      if (findings.length === 0) {
        onToast('ما لقيت عمود «العنوان» أو «الملاحظة» في الملف');
        return;
      }
      await saveClientProject(uid, { id: target.id, name: target.name, fileName: file.name, findings });
      onToast(
        `تم حفظ «${target.name}»: ${findings.length} ملاحظة${
          findings.length >= MAX_PROJECT_FINDINGS ? ' (الحد الأعلى)' : ''
        }`
      );
      if (!target.id) setName('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر قراءة الملف');
    } finally {
      setBusy(null);
    }
  };

  const handleNewFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const projectName = name.trim() || file.name.replace(/\.(xlsx|xls|csv)$/i, '');
    void importFile(file, { name: projectName });
  };

  const handleReplaceFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = replaceTargetRef.current;
    if (!file || !target) return;
    void importFile(file, { id: target.id, name: target.name });
  };

  const handleDelete = async (p: ClientProject) => {
    if (!window.confirm(`حذف مشروع «${p.name}» وملاحظاته السابقة؟ التقارير ما تتأثر.`)) return;
    setBusy(p.id);
    try {
      await deleteClientProject(uid, p.id);
      onToast(`تم حذف «${p.name}»`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر الحذف');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
      <div className="flex items-start gap-2">
        <Building2 className="w-4 h-4 text-[#0F5C4D] mt-0.5" />
        <div>
          <div className="text-sm font-semibold text-[#0F172A]">مشاريع العملاء</div>
          <div className="text-xs text-[#64748B] mt-0.5 leading-relaxed">
            أضف المشروع (مثل مجتمع سكني) وارفع Excel فيه الملاحظات اللي شفتها في تقاريره السابقة. لما تربط
            التقرير بالمشروع تطلع لك هذي الملاحظات في الميدان مع ملاحظات البرنامج وعليها نقطة وردية. المكرر من ملاحظات البرنامج ما يطلع مرتين. يقبل ملف «تقرير_الملاحظات.xlsx»
            من التطبيق أو أي ملف فيه عمود «العنوان» أو «الملاحظة».
          </div>
        </div>
      </div>

      {projects.length > 0 && (
        <div className="space-y-2">
          {projects.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[#E2E8F0]"
            >
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#0F172A] truncate">{p.name}</div>
                <div className="text-[11px] text-[#64748B] truncate">
                  {(p.findings || []).length} ملاحظة{p.fileName ? ` · ${p.fileName}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => {
                    replaceTargetRef.current = p;
                    replaceFileRef.current?.click();
                  }}
                  className="h-8 px-2.5 rounded-lg border border-[#CBD5E1] text-[11px] font-medium text-[#0F172A] flex items-center gap-1 disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy === p.id ? 'animate-spin' : ''}`} />
                  <span>تحديث الملف</span>
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => handleDelete(p)}
                  className="w-8 h-8 rounded-lg border border-[#FECACA] text-[#DC2626] flex items-center justify-center disabled:opacity-60"
                  aria-label={`حذف ${p.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="اسم المشروع (مثل: روشن — سدرة)"
          maxLength={80}
          className="flex-1 min-w-[180px] h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm text-[#0F172A] focus:outline-none focus:border-[#0F5C4D]"
        />
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => newFileRef.current?.click()}
          className="h-10 px-3.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
        >
          {busy === 'new' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          <FileSpreadsheet className="w-4 h-4" />
          <span>إضافة مشروع + Excel</span>
        </button>
      </div>

      <input ref={newFileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleNewFile} />
      <input
        ref={replaceFileRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={handleReplaceFile}
      />
    </div>
  );
};
