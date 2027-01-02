import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, ExternalLink, IdCard } from 'lucide-react';
import { UserProfile, Workspace } from '../types/mudawwin';
import { EngineerPage, EngineerPageShow, PAGE_LIMITS, SampleReport, renderEngineerPage } from '../lib/engineerPageHtml';
import { MyEngineerPage, SampleChoices, loadMyPage, loadSampleChoices, pageErrorText, saveMyPage } from '../lib/engineerPage';
import { engineerPageUrl } from '../lib/publicUrl';
import { resolvePhotoDisplayUrl } from '../lib/photoVault';
import { ProLock } from './ProLock';

const FIELD = 'w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]';
const LABEL = 'block text-xs font-semibold text-[#0F172A] mb-1.5';
const SMALL = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8F9FA] disabled:opacity-50';

const SHOW: { key: keyof EngineerPageShow; label: string }[] = [
  { key: 'sce', label: 'رقم عضوية الهيئة السعودية للمهندسين' },
  { key: 'count', label: 'عدد التقارير التي أصدرتها' },
  { key: 'whatsapp', label: 'زر واتساب' },
  { key: 'inReports', label: 'رابط الصفحة في تقارير عملائك' },
];

/** The middle square of a photo, small enough to keep with the page. */
async function fileToImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => {
      const el = new Image();
      el.onload = () => ok(el);
      el.onerror = () => no(new Error('تعذر قراءة الصورة'));
      el.src = url;
    });
    const side = Math.min(img.width, img.height);
    const size = Math.min(480, side);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx || !size) throw new Error('تعذر تجهيز الصورة');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
    return canvas.toDataURL('image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const emptyPage = (profile: UserProfile): EngineerPage => ({
  slug: '',
  published: false,
  imageKind: 'photo',
  imageDataUrl: '',
  bio: '',
  city: '',
  services: [],
  whatsapp: profile.phone || '',
  show: { sce: true, count: true, whatsapp: true, inReports: true },
  sample: null,
});

interface EngineerPageSettingsProps {
  workspace: Workspace;
  profile: UserProfile;
  open: boolean;
  onToast: (msg: string) => void;
  onOpenBilling?: () => void;
}

/** «محترف»: the engineer writes his public page, sees it as people will, and publishes or hides it. */
export const EngineerPageSettings: React.FC<EngineerPageSettingsProps> = ({ workspace, profile, open, onToast, onOpenBilling }) => {
  const [mine, setMine] = useState<MyEngineerPage | null>(null);
  const [page, setPage] = useState<EngineerPage>(() => emptyPage(profile));
  const [services, setServices] = useState('');
  const [reportId, setReportId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [choices, setChoices] = useState<SampleChoices | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [tryAgain, setTryAgain] = useState(0);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const show = (r: MyEngineerPage) => {
    const p = r.page || emptyPage(profile);
    setMine(r);
    setPage(p);
    setServices(p.services.join('\n'));
    setReportId(p.sample?.reportId || '');
    setPicked(p.sample?.items.map((i) => i.defectId) || []);
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    setError('');
    loadMyPage(workspace.id)
      .then((r) => active && show(r))
      .catch((e) => active && setError(pageErrorText(e)));
    return () => {
      active = false;
    };
    // The form starts from what is saved, once for each account
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspace.id, tryAgain]);

  useEffect(() => {
    setChoices(null);
    setPhotos({});
    if (!reportId) return;
    let active = true;
    loadSampleChoices(workspace.id, reportId)
      .then((c) => {
        if (!active) return;
        setChoices(c);
        setPicked((ids) => ids.filter((id) => c.items.some((i) => i.defectId === id)));
      })
      .catch((e) => active && onToast(pageErrorText(e)));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId, workspace.id]);

  useEffect(() => {
    let active = true;
    for (const it of choices?.items || []) {
      if (!picked.includes(it.defectId) || !it.photoId || photos[it.photoId]) continue;
      resolvePhotoDisplayUrl(it.photoUrl, it.photoId, { workspaceId: workspace.id, reportId })
        .then((url) => active && url && setPhotos((p) => ({ ...p, [it.photoId]: url })))
        .catch(() => {});
    }
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choices, picked, reportId, workspace.id]);

  const serviceList = useMemo(
    () => services.split('\n').map((x) => x.trim().slice(0, PAGE_LIMITS.service)).filter(Boolean).slice(0, PAGE_LIMITS.services),
    [services]
  );

  const previewHtml = useMemo(() => {
    if (!preview || !mine) return '';
    const sample: SampleReport | null =
      choices && picked.length
        ? { ...choices, reportId, items: picked.map((id) => choices.items.find((i) => i.defectId === id)).filter((i) => i !== undefined) }
        : null;
    return renderEngineerPage({ ...page, services: serviceList, sample }, mine.owner, {
      page: '',
      image: page.imageDataUrl,
      photo: (i) => photos[i.photoId] || '',
    });
  }, [preview, mine, page, serviceList, choices, picked, photos, reportId]);

  const set = (patch: Partial<EngineerPage>) => setPage((p) => ({ ...p, ...patch }));

  const save = async (published: boolean) => {
    setBusy(true);
    try {
      const wasPublished = Boolean(mine?.page?.published);
      const r = await saveMyPage(workspace.id, {
        ...page,
        published,
        services: serviceList,
        sample: reportId && picked.length ? { reportId, defectIds: picked } : null,
      });
      show(r);
      onToast(published ? (wasPublished ? 'تم حفظ التعديلات' : 'تم نشر صفحتك') : wasPublished ? 'تم إخفاء الصفحة' : 'تم حفظ المسودة');
    } catch (e) {
      onToast(pageErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const live = mine?.page?.published ? engineerPageUrl(mine.page.slug) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(live);
      onToast('تم نسخ الرابط');
    } catch {
      onToast('تعذر النسخ. حدد الرابط وانسخه يدويًا.');
    }
  };

  const toggle = (id: string) =>
    setPicked((ids) => {
      if (ids.includes(id)) return ids.filter((x) => x !== id);
      if (ids.length >= PAGE_LIMITS.sample) {
        onToast(`اختر ${PAGE_LIMITS.sample} ملاحظات كحد أقصى`);
        return ids;
      }
      return [...ids, id];
    });

  return (
    <section className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
      <div className="flex items-center gap-2 pb-4 border-b border-[#E2E8F0]">
        <IdCard className="w-4 h-4 text-[#0F5C4D] shrink-0" />
        <div>
          <h2 className="text-base font-display font-bold text-[#0F172A]">صفحتك التعريفية</h2>
          <p className="text-xs text-[#64748B]">رابط باسمك تشاركه مع عملائك. لا تظهر للناس إلا بعد نشرها.</p>
        </div>
      </div>

      {!open ? (
        <ProLock text="الصفحة التعريفية في باقة «محترف». إن كانت لديك صفحة فهي محفوظة، وتعود مع الاشتراك." onOpenBilling={onOpenBilling} />
      ) : error ? (
        <div className="flex items-center justify-between gap-3 text-xs text-[#B91C1C]">
          <span>{error}</span>
          <button type="button" onClick={() => setTryAgain((n) => n + 1)} className={SMALL}>إعادة المحاولة</button>
        </div>
      ) : !mine ? (
        <p className="text-xs text-[#64748B]">جاري التحميل...</p>
      ) : (
        <>
          {live && (
            <div className="flex flex-wrap items-center gap-2">
              <code dir="ltr" className="flex-1 min-w-[200px] truncate select-all px-3.5 h-9 leading-9 rounded-xl bg-[#ECFDF5] text-xs text-[#0F5C4D]">
                {live.replace(/^https?:\/\//, '')}
              </code>
              <button type="button" onClick={copy} className={SMALL}>
                <Copy className="w-3.5 h-3.5" />
                <span>نسخ</span>
              </button>
              <a href={live} target="_blank" rel="noopener" className={SMALL}>
                <ExternalLink className="w-3.5 h-3.5" />
                <span>فتح</span>
              </a>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ep-slug" className={LABEL}>اسم الرابط (بالإنجليزية)</label>
              <div dir="ltr" className="flex items-center rounded-xl border border-[#CBD5E1] focus-within:border-[#0F5C4D] overflow-hidden">
                <span className="pl-3.5 text-sm text-[#64748B] whitespace-nowrap">{engineerPageUrl('').replace(/^https?:\/\//, '')}</span>
                <input
                  id="ep-slug"
                  type="text"
                  value={page.slug}
                  maxLength={30}
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '') })}
                  placeholder="eng-name"
                  className="flex-1 min-w-0 pr-3.5 py-2.5 text-sm focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label htmlFor="ep-city" className={LABEL}>المدينة أو المدن</label>
              <input id="ep-city" type="text" maxLength={PAGE_LIMITS.city} value={page.city} onChange={(e) => set({ city: e.target.value })} placeholder="الرياض والخرج" className={FIELD} />
            </div>
          </div>

          <div>
            <span className={LABEL}>الصورة</span>
            <div className="flex flex-wrap items-center gap-3">
              <div className={`w-16 h-16 bg-[#F1F4F6] overflow-hidden shrink-0 ${page.imageKind === 'logo' ? 'rounded-xl' : 'rounded-full'}`}>
                {page.imageDataUrl && (
                  <img src={page.imageDataUrl} alt="" className={`w-full h-full ${page.imageKind === 'logo' ? 'object-contain p-1' : 'object-cover'}`} />
                )}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    set({ imageDataUrl: await fileToImage(file), imageKind: 'photo' });
                  } catch (err) {
                    onToast(err instanceof Error ? err.message : 'تعذر قراءة الصورة');
                  }
                }}
              />
              <button type="button" onClick={() => fileRef.current?.click()} className={SMALL}>رفع صورة</button>
              {workspace.companyLogoDataUrl && (
                <button type="button" onClick={() => set({ imageDataUrl: workspace.companyLogoDataUrl || '', imageKind: 'logo' })} className={SMALL}>
                  استخدام شعاري
                </button>
              )}
              {page.imageDataUrl && (
                <button type="button" onClick={() => set({ imageDataUrl: '' })} className="h-9 px-3 rounded-xl text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2]">
                  حذف
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ep-bio" className={LABEL}>نبذة عنك</label>
              <textarea id="ep-bio" rows={5} maxLength={PAGE_LIMITS.bio} value={page.bio} onChange={(e) => set({ bio: e.target.value })} placeholder="خبرتك وما يميّز فحصك" className={`${FIELD} leading-relaxed`} />
            </div>
            <div>
              <label htmlFor="ep-services" className={LABEL}>خدماتك (كل خدمة في سطر، حتى {PAGE_LIMITS.services})</label>
              <textarea id="ep-services" rows={5} value={services} onChange={(e) => setServices(e.target.value)} placeholder={'فحص فيلا قبل الشراء\nفحص شقة قبل الاستلام'} className={`${FIELD} leading-relaxed`} />
            </div>
          </div>

          <fieldset>
            <legend className={LABEL}>ما يظهر في الصفحة</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
              {SHOW.map((s) => (
                <label key={s.key} className="flex items-center gap-2.5 min-h-[40px] text-sm text-[#334155] cursor-pointer">
                  <input type="checkbox" checked={page.show[s.key]} onChange={(e) => set({ show: { ...page.show, [s.key]: e.target.checked } })} className="w-4 h-4 accent-[#0F5C4D]" />
                  <span>{s.label}</span>
                </label>
              ))}
            </div>
            {page.show.whatsapp && (
              <div className="mt-2 max-w-xs">
                <label htmlFor="ep-wa" className={LABEL}>رقم الواتساب</label>
                <input id="ep-wa" type="tel" dir="ltr" maxLength={20} value={page.whatsapp} onChange={(e) => set({ whatsapp: e.target.value })} placeholder="05xxxxxxxx" className={FIELD} />
              </div>
            )}
          </fieldset>

          <div className="space-y-3">
            <div>
              <label htmlFor="ep-report" className={LABEL}>نموذج من تقاريرك</label>
              <select id="ep-report" value={reportId} onChange={(e) => { setReportId(e.target.value); setPicked([]); }} className={`${FIELD} bg-white`}>
                <option value="">بدون نموذج</option>
                {mine.reports.map((r) => (
                  <option key={r.id} value={r.id}>{[r.title, r.city, r.issuedAt].filter(Boolean).join(' · ')}</option>
                ))}
              </select>
              <p className="text-xs text-[#64748B] mt-1.5 leading-relaxed">
                {mine.reports.length
                  ? `اختر حتى ${PAGE_LIMITS.sample} ملاحظات. تظهر بنصها وأول صورة لها، مع نوع المبنى والمدينة، بدون اسم العميل والحي والصك. راجع الصور قبل النشر.`
                  : 'يمكنك إضافة نموذج بعد إصدار أول تقرير.'}
              </p>
            </div>
            {reportId && !choices && <p className="text-xs text-[#64748B]">جاري تحميل الملاحظات...</p>}
            {choices && (
              <div className="max-h-64 overflow-y-auto rounded-xl border border-[#E2E8F0] divide-y divide-[#E2E8F0]">
                {choices.items.map((it) => (
                  <label key={it.defectId} className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-[#0F172A] cursor-pointer hover:bg-[#F8F9FA]">
                    <input type="checkbox" checked={picked.includes(it.defectId)} onChange={() => toggle(it.defectId)} className="w-4 h-4 shrink-0 accent-[#0F5C4D]" />
                    <span className="flex-1 min-w-0">{it.title}</span>
                    <span className="text-xs text-[#64748B] shrink-0">{it.photoId ? it.section : `${it.section} · بدون صورة`}</span>
                  </label>
                ))}
                {choices.items.length === 0 && <p className="px-3.5 py-3 text-xs text-[#64748B]">لا توجد ملاحظات مناسبة في هذا التقرير.</p>}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-4 border-t border-[#E2E8F0]">
            <button type="button" disabled={busy || !page.slug} onClick={() => save(true)} className="h-10 px-5 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] disabled:opacity-50">
              {busy ? 'جاري الحفظ...' : live ? 'حفظ التعديلات' : 'نشر الصفحة'}
            </button>
            <button type="button" disabled={busy || !page.slug} onClick={() => save(false)} className={`${SMALL} h-10 px-4`}>
              {live ? 'إخفاء الصفحة' : 'حفظ كمسودة'}
            </button>
            <button type="button" onClick={() => setPreview((v) => !v)} aria-expanded={preview} className={`${SMALL} h-10 px-4`}>
              {preview ? 'إغلاق المعاينة' : 'معاينة'}
            </button>
          </div>

          {preview && (
            <iframe title="معاينة الصفحة" srcDoc={previewHtml} sandbox="allow-same-origin" className="w-full h-[640px] rounded-xl border border-[#E2E8F0] bg-white" />
          )}
        </>
      )}
    </section>
  );
};
