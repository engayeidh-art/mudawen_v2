import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { UserProfile, Workspace } from '../types/mudawwin';
import { saveWorkspaceBranding } from '../lib/mudawwinService';
import { ProLock } from './ProLock';

interface CompanyBrandSettingsProps {
  workspace: Workspace;
  profile: UserProfile;
  open: boolean;
  onToast: (msg: string) => void;
  onOpenBilling?: () => void;
}

/** Shrinks an uploaded logo to at most 480×240 so it fits in the workspace document. */
async function fileToLogoDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة'));
      el.src = url;
    });
    const scale = Math.min(1, 480 / img.width, 240 / img.height);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذر تجهيز الشعار');
    ctx.drawImage(img, 0, 0, w, h);
    let out = canvas.toDataURL('image/png');
    if (out.length > 280000) out = canvas.toDataURL('image/jpeg', 0.85);
    if (out.length > 280000) throw new Error('الشعار كبير، جرّب صورة أصغر');
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** «محترف»: the engineer's logo and office name on the report cover. */
export const CompanyBrandSettings: React.FC<CompanyBrandSettingsProps> = ({
  workspace,
  profile,
  open,
  onToast,
  onOpenBilling,
}) => {
  const isOwner = workspace.ownerId === profile.uid;

  const [companyName, setCompanyName] = useState(workspace.companyName || '');
  const [savingLogo, setSavingLogo] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => setCompanyName(workspace.companyName || ''), [workspace.companyName]);

  const handleLogoFile = async (file: File | undefined) => {
    if (!file) return;
    setSavingLogo(true);
    try {
      const dataUrl = await fileToLogoDataUrl(file);
      await saveWorkspaceBranding(workspace.id, { companyLogoDataUrl: dataUrl });
      onToast('تم حفظ شعار الشركة — يظهر على غلاف التقارير');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر حفظ الشعار');
    } finally {
      setSavingLogo(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSaveName = async () => {
    setSavingLogo(true);
    try {
      await saveWorkspaceBranding(workspace.id, { companyName });
      onToast('تم حفظ اسم الشركة');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر الحفظ');
    } finally {
      setSavingLogo(false);
    }
  };

  const handleRemoveLogo = async () => {
    setSavingLogo(true);
    try {
      await saveWorkspaceBranding(workspace.id, { companyLogoDataUrl: '' });
      onToast('تم حذف الشعار');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر الحذف');
    } finally {
      setSavingLogo(false);
    }
  };

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
      <div className="flex items-center gap-2 pb-4 border-b border-[#E2E8F0]">
        <ImagePlus className="w-4 h-4 text-[#0F5C4D]" />
        <div>
          <h2 className="text-base font-display font-bold text-[#0F172A]">شعارك على التقرير</h2>
          <p className="text-xs text-[#64748B]">يظهر على غلاف التقارير التي تصدرها وأنت على باقة «محترف».</p>
        </div>
      </div>

      {!open ? (
        <ProLock text="شعارك واسم مكتبك على غلاف التقرير في باقة «محترف»." onOpenBilling={onOpenBilling} />
      ) : (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="w-[160px] h-[80px] rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] flex items-center justify-center overflow-hidden">
            {workspace.companyLogoDataUrl ? (
              <img src={workspace.companyLogoDataUrl} alt="شعار الشركة" className="max-w-full max-h-full object-contain" />
            ) : (
              <span className="text-[11px] text-[#94A3B8]">بدون شعار</span>
            )}
          </div>
          {isOwner ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => handleLogoFile(e.target.files?.[0])}
              />
              <button
                type="button"
                disabled={savingLogo}
                onClick={() => fileRef.current?.click()}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8F9FA] disabled:opacity-50"
              >
                <ImagePlus className="w-4 h-4" />
                <span>{workspace.companyLogoDataUrl ? 'تغيير الشعار' : 'رفع الشعار'}</span>
              </button>
              {workspace.companyLogoDataUrl && (
                <button
                  type="button"
                  disabled={savingLogo}
                  onClick={handleRemoveLogo}
                  className="px-3 py-2 rounded-xl text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
                >
                  حذف
                </button>
              )}
            </div>
          ) : (
            <span className="text-xs text-[#64748B]">يغيّر الشعار صاحب الحساب فقط.</span>
          )}
        </div>
        {isOwner && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="اسم الشركة أو المكتب (يظهر بجانب الشعار)"
              className="flex-1 min-w-[220px] px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
            />
            <button
              type="button"
              disabled={savingLogo || companyName.trim() === (workspace.companyName || '')}
              onClick={handleSaveName}
              className="px-4 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] disabled:opacity-50"
            >
              حفظ الاسم
            </button>
          </div>
        )}
      </div>
      )}
    </div>
  );
};
