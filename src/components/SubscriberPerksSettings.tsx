import React, { useEffect, useRef, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { ImagePlus, Lock, Mail, Trash2, UserPlus, Users } from 'lucide-react';
import { db } from '../lib/firebase';
import { UserProfile, Workspace } from '../types/mudawwin';
import {
  WorkspaceMemberInfo,
  cancelWorkspaceInvite,
  inviteWorkspaceMember,
  removeWorkspaceMember,
  saveWorkspaceBranding,
} from '../lib/mudawwinService';
import { useIsSubscriber } from '../lib/subscription';

interface SubscriberPerksSettingsProps {
  workspace: Workspace;
  profile: UserProfile;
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

export const SubscriberPerksSettings: React.FC<SubscriberPerksSettingsProps> = ({
  workspace,
  profile,
  onToast,
  onOpenBilling,
}) => {
  const isSubscriber = useIsSubscriber();
  const isOwner = workspace.ownerId === profile.uid;

  // ---------- company logo ----------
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

  // ---------- team ----------
  const [members, setMembers] = useState<WorkspaceMemberInfo[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [busyTeam, setBusyTeam] = useState(false);
  useEffect(() => {
    return onSnapshot(
      collection(db, 'workspaces', workspace.id, 'members'),
      (snap) => setMembers(snap.docs.map((d) => ({ ...(d.data() as WorkspaceMemberInfo), uid: d.id }))),
      () => setMembers([])
    );
  }, [workspace.id]);

  const memberIds = workspace.memberIds || [];
  const invited = workspace.invitedEmails || [];
  const maxMembers = Math.max(1, workspace.maxMembers || 1);
  const seatsLeft = Math.max(0, maxMembers - memberIds.length);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSubscriber) {
      onToast('إضافة فاحصين للمشتركين في الباقة الشهرية');
      return;
    }
    if (seatsLeft - invited.length <= 0) {
      onToast(`اشتراكك يسمح بـ ${maxMembers} فاحص. احذف دعوة أو تواصل معنا لزيادة العدد.`);
      return;
    }
    setBusyTeam(true);
    try {
      await inviteWorkspaceMember(workspace, inviteEmail);
      setInviteEmail('');
      onToast('تم إرسال الدعوة — يقبلها الفاحص من حسابه في مدوّن');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر إرسال الدعوة');
    } finally {
      setBusyTeam(false);
    }
  };

  const memberLabel = (uid: string) => {
    if (uid === profile.uid) return `م. ${profile.fullName} (أنت)`;
    const m = members.find((x) => x.uid === uid);
    return m?.fullName ? `م. ${m.fullName}` : m?.email || 'فاحص';
  };

  const lockedNote = (
    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FCD34D]/60">
      <span className="flex items-start gap-2 text-xs text-[#92400E] leading-relaxed">
        <Lock className="w-4 h-4 shrink-0 mt-0.5" />
        <span>شعار شركتك على التقرير وإضافة فاحصين تحت حسابك للمشتركين في الباقة الشهرية.</span>
      </span>
      {onOpenBilling && (
        <button
          type="button"
          onClick={onOpenBilling}
          className="px-3.5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
        >
          اشترك في الباقة الشهرية
        </button>
      )}
    </div>
  );

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
      <div className="flex items-center gap-2 pb-4 border-b border-[#E2E8F0]">
        <Users className="w-4 h-4 text-[#0F5C4D]" />
        <div>
          <h2 className="text-base font-display font-bold text-[#0F172A] flex items-center gap-2">
            <span>الشركة والفريق</span>
            <span className="px-2 py-0.5 rounded-full bg-[#0F5C4D]/10 text-[#0F5C4D] text-[10.5px] font-semibold">
              للمشتركين
            </span>
          </h2>
          <p className="text-xs text-[#64748B]">شعار شركتك على غلاف التقرير، وفاحصين يشتغلون تحت حسابك ورصيدك.</p>
        </div>
      </div>

      {!isSubscriber && lockedNote}

      {/* Company logo */}
      <div className={`space-y-3 ${isSubscriber ? '' : 'opacity-60 pointer-events-none'}`} aria-disabled={!isSubscriber}>
        <div className="text-sm font-semibold text-[#0F172A]">شعار الشركة على التقرير</div>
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
            <span className="text-xs text-[#64748B]">صاحب الحساب هو اللي يغيّر الشعار.</span>
          )}
        </div>
        {isOwner && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="اسم الشركة أو المكتب (يظهر جنب الشعار)"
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

      {/* Team */}
      <div className={`space-y-3 pt-4 border-t border-[#E2E8F0] ${isSubscriber ? '' : 'opacity-60 pointer-events-none'}`} aria-disabled={!isSubscriber}>
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-semibold text-[#0F172A]">الفاحصين تحت حسابك</div>
          <span className="text-xs font-mono text-[#475569]">
            {memberIds.length} / {maxMembers}
          </span>
        </div>
        <p className="text-xs text-[#64748B] leading-relaxed">
          الفاحص يسوّي حسابه في مدوّن بنفس الإيميل ويقبل الدعوة. يشوف تقارير الفريق ويصدر من رصيدك.
          {maxMembers <= 1 && ' اشتراكك الحالي لفاحص واحد، تواصل معنا لزيادة العدد.'}
        </p>
        <ul className="space-y-1.5">
          {memberIds.map((uid) => (
            <li
              key={uid}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-xs"
            >
              <span className="font-medium text-[#0F172A]">
                {memberLabel(uid)}
                <span className="text-[#64748B] font-normal mr-1.5">
                  {uid === workspace.ownerId ? '· صاحب الحساب' : '· فاحص'}
                </span>
              </span>
              {isOwner && uid !== workspace.ownerId && (
                <button
                  type="button"
                  disabled={busyTeam}
                  onClick={async () => {
                    if (!window.confirm(`إزالة ${memberLabel(uid)} من الفريق؟ تقاريره تبقى في حسابك.`)) return;
                    setBusyTeam(true);
                    try {
                      await removeWorkspaceMember(workspace, uid);
                      onToast('تمت إزالة الفاحص');
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : 'تعذر الإزالة');
                    } finally {
                      setBusyTeam(false);
                    }
                  }}
                  className="p-1.5 rounded-lg text-[#DC2626] hover:bg-[#FEF2F2]"
                  aria-label="إزالة"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          ))}
          {invited.map((email) => (
            <li
              key={email}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-dashed border-[#CBD5E1] text-xs"
            >
              <span className="flex items-center gap-1.5 text-[#475569]" dir="ltr">
                <Mail className="w-3.5 h-3.5" />
                {email}
                <span dir="rtl" className="text-[#94A3B8]">· بانتظار القبول</span>
              </span>
              {isOwner && (
                <button
                  type="button"
                  disabled={busyTeam}
                  onClick={async () => {
                    setBusyTeam(true);
                    try {
                      await cancelWorkspaceInvite(workspace.id, email);
                      onToast('تم إلغاء الدعوة');
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : 'تعذر الإلغاء');
                    } finally {
                      setBusyTeam(false);
                    }
                  }}
                  className="text-[11px] font-medium text-[#DC2626] hover:underline"
                >
                  إلغاء
                </button>
              )}
            </li>
          ))}
        </ul>
        {isOwner && (
          <form onSubmit={handleInvite} className="flex flex-wrap items-center gap-2">
            <input
              type="email"
              dir="ltr"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="inspector@example.com"
              className="flex-1 min-w-[220px] px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm text-left focus:outline-none focus:border-[#0F5C4D]"
            />
            <button
              type="submit"
              disabled={busyTeam || !inviteEmail.trim()}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] disabled:opacity-50"
            >
              <UserPlus className="w-4 h-4" />
              <span>دعوة فاحص</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
