import React, { useEffect, useState } from 'react';
import { Check, FileText, Lock, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import { InspectionReport, NotesLibraryData, ReportTextDefaults, UserCustomization, UserProfile, Workspace } from '../types/mudawwin';
import { DEFAULT_REPORT_TEXT_DEFAULTS } from '../data/sbcCatalog';
import { updateUnlockedProfileFields } from '../lib/mudawwinService';
import { normalizeCustomization } from '../lib/customization';
import { ClientProjectsSettings } from './ClientProjectsSettings';
import { AiConnectSettings } from './AiConnectSettings';
import { DeletedReports } from './DeletedReports';
import { SubscriberPerksSettings } from './SubscriberPerksSettings';
import { SUBSCRIBERS_ONLY_MSG, useIsSubscriber } from '../lib/subscription';

interface ReportSettingsViewProps {
  profile: UserProfile;
  onOpenIdentityModal: () => void;
  onToast: (msg: string) => void;
  notesLibrary?: NotesLibraryData;
  deletedReports: InspectionReport[];
  canDelete: boolean;
  workspace?: Workspace | null;
  onOpenBilling?: () => void;
}

export const ReportSettingsView: React.FC<ReportSettingsViewProps> = ({
  profile,
  onOpenIdentityModal,
  onToast,
  notesLibrary,
  deletedReports,
  canDelete,
  workspace,
  onOpenBilling,
}) => {
  const isSubscriber = useIsSubscriber();
  const [specialty, setSpecialty] = useState(profile.specialty || '');
  const [texts, setTexts] = useState<ReportTextDefaults>({
    defaultTitle: profile.reportTextDefaults?.defaultTitle || DEFAULT_REPORT_TEXT_DEFAULTS.defaultTitle,
    introduction: profile.reportTextDefaults?.introduction || DEFAULT_REPORT_TEXT_DEFAULTS.introduction,
    closingNote: profile.reportTextDefaults?.closingNote || DEFAULT_REPORT_TEXT_DEFAULTS.closingNote,
    termsAndScope: profile.reportTextDefaults?.termsAndScope || DEFAULT_REPORT_TEXT_DEFAULTS.termsAndScope,
  });
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);

  useEffect(() => {
    setSpecialty(profile.specialty || '');
    setTexts({
      defaultTitle: profile.reportTextDefaults?.defaultTitle || DEFAULT_REPORT_TEXT_DEFAULTS.defaultTitle,
      introduction: profile.reportTextDefaults?.introduction || DEFAULT_REPORT_TEXT_DEFAULTS.introduction,
      closingNote: profile.reportTextDefaults?.closingNote || DEFAULT_REPORT_TEXT_DEFAULTS.closingNote,
      termsAndScope: profile.reportTextDefaults?.termsAndScope || DEFAULT_REPORT_TEXT_DEFAULTS.termsAndScope,
    });
  }, [profile.specialty, profile.reportTextDefaults]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cleanDefaults: ReportTextDefaults = {
        defaultTitle: (texts.defaultTitle.trim() || DEFAULT_REPORT_TEXT_DEFAULTS.defaultTitle).slice(0, 180),
        introduction: texts.introduction.trim().slice(0, 2000),
        closingNote: texts.closingNote.trim().slice(0, 2000),
        termsAndScope: texts.termsAndScope.trim().slice(0, 4000),
      };
      await updateUnlockedProfileFields(profile.uid, {
        specialty: specialty.trim().slice(0, 80),
        reportTextDefaults: cleanDefaults,
      });
      setSavedFlag(true);
      setTimeout(() => setSavedFlag(false), 2500);
      onToast('تم حفظ نصوص التقرير الافتراضية بنجاح');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات');
    } finally {
      setSaving(false);
    }
  };

  // Customization switches save right away (no Save button needed)
  const [custom, setCustom] = useState<UserCustomization>(profile.customization || {});
  const [savingCustom, setSavingCustom] = useState<keyof UserCustomization | null>(null);
  useEffect(() => {
    setCustom(profile.customization || {});
  }, [profile.customization]);

  const handleToggleCustom = async (key: keyof UserCustomization, label: string) => {
    if (!isSubscriber) {
      onToast(SUBSCRIBERS_ONLY_MSG);
      return;
    }
    const prev = custom;
    const next: UserCustomization = {
      ...normalizeCustomization(custom),
      [key]: !custom[key],
    };
    setCustom(next);
    setSavingCustom(key);
    try {
      await updateUnlockedProfileFields(profile.uid, { customization: next });
      onToast(`${next[key] ? 'تم تشغيل' : 'تم إيقاف'} «${label}»`);
    } catch (err) {
      setCustom(prev);
      onToast(err instanceof Error ? err.message : 'تعذر حفظ التخصيص');
    } finally {
      setSavingCustom(null);
    }
  };

  const customOptions: { key: keyof UserCustomization; label: string; hint: string }[] = [
    {
      key: 'newProjectsWithoutRooms',
      label: 'المشاريع الجديدة بدون غرف',
      hint: 'يصبح كل دور فراغاً واحداً وتُسجَّل الملاحظة على الدور مباشرة. يمكن تغييرها لكل مشروع عند إنشائه، ولا تتغير المشاريع الحالية.',
    },
    {
      key: 'showAllLibraryItems',
      label: 'إظهار كل البنود في كل المشاريع',
      hint: 'كل البنود والمكونات والملاحظات تظهر بنفس هيكلها (مجمّعة حسب الفراغ) في كل غرفة، بدلاً من إخفائها حسب نوع الغرفة. تعمل تلقائياً في المشاريع بدون غرف.',
    },
    {
      key: 'nightTheme',
      label: 'الوضع الداكن',
      hint: 'ألوان داكنة مريحة للعين في المكتب، والجوال يفتح على الوضع الداكن. التقرير المطبوع يبقى أبيض.',
    },
    {
      key: 'voiceNotes',
      label: 'الوضع الصوتي',
      hint: 'بعد حفظ ملاحظة «أخرى» أو ملاحظة تكتبها بنفسك في الجوال يظهر مسجّل صوتي: تسجيل، إعادة، حفظ، ويمكن تخطيه. الملاحظات الجاهزة لا يظهر لها مسجّل. يُحفظ التسجيل مع الملاحظة ويمكن سماعه في المكتب.',
    },
    {
      key: 'bigButtons',
      label: 'أزرار كبيرة (استخدام بيد واحدة)',
      hint: 'خط أكبر وأزرار أعرض في الجوال، أسهل بإصبع واحد وتحت الشمس.',
    },
    {
      key: 'fullCoverage',
      label: 'التغطية الكاملة (تصوير جميع البنود قبل المغادرة)',
      hint: 'شاشة مستقلة في الجوال تعرض لكل دور البنود التي لم تُسجّل لها ملاحظة، مثل «متبقٍ: فتحة الصيانة». يمكن تصويرها كسليمة أو تعليمها «غير موجود»، ويظهر تنبيه قبل إنهاء الفحص إن بقي بند.',
    },
  ];

  const handleResetDefaults = () => {
    setTexts({ ...DEFAULT_REPORT_TEXT_DEFAULTS });
    onToast('تمت استعادة جميع النصوص الافتراضية — اضغط «حفظ الإعدادات» لتثبيتها');
  };

  const handleResetSingleField = (field: keyof ReportTextDefaults, label: string) => {
    setTexts((prev) => ({ ...prev, [field]: DEFAULT_REPORT_TEXT_DEFAULTS[field] }));
    onToast(`تمت استعادة الافتراضي لـ «${label}» — اضغط «حفظ الإعدادات» لتثبيته`);
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#0F172A]">الإعدادات</h1>
        <p className="text-sm text-[#475569] mt-1">
          خصّص النصوص الافتراضية التي تظهر تلقائياً في تقاريرك الجديدة بدون التأثير على التقارير الصادرة سابقاً.
        </p>
      </div>

      {/* Engineer Identity Summary Card */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 text-xs">
          <div className="flex items-center gap-1.5 text-[#0F5C4D] font-semibold">
            <Lock className="w-3.5 h-3.5" />
            <span>هوية المهندس المقفلة</span>
          </div>
          <div className="text-sm font-bold text-[#0F172A]">م. {profile.fullName}</div>
          <div className="text-[#475569] font-mono">
            عضوية الهيئة: {profile.sceNumber} · الجوال: <span dir="ltr">{profile.phone}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenIdentityModal}
          className="px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8F9FA]"
        >
          طلب تعديل الهوية
        </button>
      </div>

      <AiConnectSettings onToast={onToast} />

      {/* Customization (تخصيص) */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2 pb-4 border-b border-[#E2E8F0]">
          <SlidersHorizontal className="w-4 h-4 text-[#0F5C4D]" />
          <div>
            <h2 className="text-base font-display font-bold text-[#0F172A] flex items-center gap-2">
              <span>تخصيص</span>
              <span className="px-2 py-0.5 rounded-full bg-[#0F5C4D]/10 text-[#0F5C4D] text-[10.5px] font-semibold">
                للمشتركين
              </span>
            </h2>
            <p className="text-xs text-[#64748B]">
              تنطبق على حسابك في المكتب والجوال. الأدوار والفراغات تبقى ظاهرة دائماً.
            </p>
          </div>
        </div>
        {!isSubscriber && (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FCD34D]/60">
            <span className="flex items-start gap-2 text-xs text-[#92400E] leading-relaxed">
              <Lock className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                التخصيص ومشاريع العملاء للمشتركين في الباقة الشهرية. اختياراتك محفوظة وتعود للعمل عند الاشتراك.
              </span>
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
        )}
        <div className="space-y-2.5">
          {customOptions.map((opt) => {
            const on = isSubscriber && Boolean(custom[opt.key]);
            return (
              <button
                key={opt.key}
                type="button"
                role="switch"
                aria-checked={on}
                disabled={savingCustom !== null}
                onClick={() => handleToggleCustom(opt.key, opt.label)}
                className={`w-full flex items-start justify-between gap-4 p-3.5 rounded-xl border border-[#E2E8F0] hover:border-[#0F5C4D]/50 text-right transition-colors disabled:opacity-70 ${
                  isSubscriber ? '' : 'opacity-60'
                }`}
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-[#0F172A]">
                    {!isSubscriber && <Lock className="w-3.5 h-3.5 text-[#64748B]" />}
                    <span>{opt.label}</span>
                  </span>
                  <span className="block text-xs text-[#64748B] mt-0.5 leading-relaxed">{opt.hint}</span>
                </span>
                <span
                  className={`relative shrink-0 mt-0.5 w-10 h-6 rounded-full transition-colors ${
                    on ? 'bg-[#0F5C4D]' : 'bg-[#CBD5E1]'
                  }`}
                  aria-hidden="true"
                >
                  <span
                    style={{ backgroundColor: '#FFFFFF' }}
                    className={`absolute top-0.5 w-5 h-5 rounded-full shadow transition-all ${
                      on ? 'left-0.5' : 'left-[18px]'
                    }`}
                  />
                </span>
              </button>
            );
          })}
        </div>
        {notesLibrary && isSubscriber && (
          <ClientProjectsSettings uid={profile.uid} notesLibrary={notesLibrary} onToast={onToast} />
        )}
      </div>

      {/* Subscriber perks: company logo on the report + team inspectors */}
      {workspace && (
        <SubscriberPerksSettings workspace={workspace} profile={profile} onToast={onToast} onOpenBilling={onOpenBilling} />
      )}

      {/* Report Texts Defaults Form */}
      <form onSubmit={handleSave} className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#0F5C4D]" />
            <div>
              <h2 className="text-base font-display font-bold text-[#0F172A]">نصوص التقرير</h2>
              <p className="text-xs text-[#64748B]">
                تُنسخ هذه النصوص تلقائياً إلى كل تقرير جديد تُنشئه. التقارير الصادرة مسبقاً تبقى محفوظة بنصوصها كما هي.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleResetDefaults}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8F9FA]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة الافتراضي</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-semibold text-[#0F172A]">
                عنوان التقرير الافتراضي
              </label>
              <button
                type="button"
                onClick={() => handleResetSingleField('defaultTitle', 'عنوان التقرير الافتراضي')}
                className="flex items-center gap-1 text-[11px] font-medium text-[#64748B] hover:text-[#0F5C4D]"
              >
                <RotateCcw className="w-3 h-3" />
                <span>استعادة الافتراضي</span>
              </button>
            </div>
            <input
              type="text"
              value={texts.defaultTitle}
              onChange={(e) => setTexts((prev) => ({ ...prev, defaultTitle: e.target.value }))}
              placeholder="مثال: تقرير فحص فني شامل"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
              التخصص الهندسي (يظهر بجانب اسمك في التقرير)
            </label>
            <input
              type="text"
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
              placeholder="مثال: هندسة مدنية"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label className="block text-xs font-semibold text-[#0F172A]">
              المقدمة (تظهر في صفحة ملخص النتائج)
            </label>
            <button
              type="button"
              onClick={() => handleResetSingleField('introduction', 'المقدمة')}
              className="flex items-center gap-1 text-[11px] font-medium text-[#64748B] hover:text-[#0F5C4D]"
            >
              <RotateCcw className="w-3 h-3" />
              <span>استعادة الافتراضي</span>
            </button>
          </div>
          <textarea
            rows={3}
            value={texts.introduction}
            onChange={(e) => setTexts((prev) => ({ ...prev, introduction: e.target.value }))}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm leading-relaxed focus:outline-none focus:border-[#0F5C4D]"
          />
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label className="block text-xs font-semibold text-[#0F172A]">
              الملاحظة الختامية (تظهر في الصفحة الأخيرة قبل توقيع المهندس)
            </label>
            <button
              type="button"
              onClick={() => handleResetSingleField('closingNote', 'الملاحظة الختامية')}
              className="flex items-center gap-1 text-[11px] font-medium text-[#64748B] hover:text-[#0F5C4D]"
            >
              <RotateCcw className="w-3 h-3" />
              <span>استعادة الافتراضي</span>
            </button>
          </div>
          <textarea
            rows={3}
            value={texts.closingNote}
            onChange={(e) => setTexts((prev) => ({ ...prev, closingNote: e.target.value }))}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm leading-relaxed focus:outline-none focus:border-[#0F5C4D]"
          />
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label className="block text-xs font-semibold text-[#0F172A]">
              الشروط والنطاق (كل سطر يُعرض كبند مستقل في صفحة الشروط والنطاق)
            </label>
            <button
              type="button"
              onClick={() => handleResetSingleField('termsAndScope', 'الشروط والنطاق')}
              className="flex items-center gap-1 text-[11px] font-medium text-[#64748B] hover:text-[#0F5C4D]"
            >
              <RotateCcw className="w-3 h-3" />
              <span>استعادة الافتراضي</span>
            </button>
          </div>
          <textarea
            rows={6}
            value={texts.termsAndScope}
            onChange={(e) => setTexts((prev) => ({ ...prev, termsAndScope: e.target.value }))}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm leading-relaxed focus:outline-none focus:border-[#0F5C4D]"
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E2E8F0]">
          {savedFlag && (
            <span className="flex items-center gap-1 text-xs font-semibold text-[#16A34A]">
              <Check className="w-4 h-4" />
              <span>تم الحفظ</span>
            </span>
          )}
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</span>
          </button>
        </div>
      </form>

      <DeletedReports reports={deletedReports} canEdit={canDelete} onToast={onToast} />
    </div>
  );
};
