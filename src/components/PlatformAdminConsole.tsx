import React, { useEffect, useRef, useState } from 'react';
import { collection, db, limit, onSnapshot, query } from '../lib/db';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Lock,
  Package,
  Plus,
  RotateCcw,
  Shield,
  Star,
  Tag,
  Trash2,
  Upload,
  UserCog,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { MediaMoveToR2Panel } from './MediaMoveToR2Panel';
import { AdminFeedbackPanel } from './AdminFeedbackPanel';
import {
  InspectionReport,
  NotesLibraryData,
  PaymentRequest,
  PlatformBillingSettings,
  ProfileChangeRequest,
  PromoOffer,
  SubscriptionPlan,
  UserProfile,
  Workspace,
} from '../types/mudawwin';
import { DEFAULT_BILLING_SETTINGS, PROPERTY_TYPES, SAUDI_CITIES } from '../data/sbcCatalog';
import { LAUNCH_PLANS } from '../data/launchPlans';
import { PlanTier, TIER_LABEL, accountPlan, readCatalog } from '../lib/planRules';
import { formatExpiryDate, planLabel } from '../lib/subscription';
import { countLibraryFindings } from '../data/notesLibraryV5';
import {
  exportNotesLibraryToExcel,
  ParsedLibraryPreview,
  parseNotesLibraryFromFile,
} from '../lib/notesLibraryExcel';
import {
  adminAdjustWorkspaceCredits,
  adminApproveBankTransfer,
  adminDeleteOffer,
  adminDeletePlan,
  adminEndPlan,
  adminFetchWorkspaceReports,
  adminGrantPlan,
  adminLaunchPlans,
  adminRejectBankTransfer,
  adminRejectIdentityChangeRequest,
  adminResetNotesLibrary,
  adminSaveBillingSettings,
  adminSaveNotesLibrary,
  adminSaveOffer,
  adminSavePlan,
  adminUpdateEngineerIdentity,
  adminUpdateLockedReportDetails,
  computeAuthoritativePaymentFromCatalog,
} from '../lib/mudawwinService';

/** What a plan document sells, as one choice in the editor. */
type PlanKind = 'basic' | 'pro' | 'report' | 'revisit' | 'monthly' | 'pack';
const PLAN_KINDS: { id: PlanKind; label: string; set: Pick<SubscriptionPlan, 'billingPeriod' | 'tier' | 'unit'> }[] = [
  { id: 'basic', label: 'باقة «انطلاقة»', set: { billingPeriod: 'monthly', tier: 'basic', unit: undefined } },
  { id: 'pro', label: 'باقة «محترف»', set: { billingPeriod: 'monthly', tier: 'pro', unit: undefined } },
  { id: 'report', label: 'تقرير إضافي', set: { billingPeriod: 'pack', tier: undefined, unit: 'report' } },
  { id: 'revisit', label: 'زيارة مراجعة', set: { billingPeriod: 'pack', tier: undefined, unit: 'revisit' } },
  { id: 'monthly', label: 'اشتراك شهري قديم', set: { billingPeriod: 'monthly', tier: undefined, unit: undefined } },
  { id: 'pack', label: 'حزمة تقارير', set: { billingPeriod: 'pack', tier: undefined, unit: undefined } },
];
const planKind = (p: Partial<SubscriptionPlan>): PlanKind =>
  p.tier || p.unit || (p.billingPeriod === 'pack' ? 'pack' : 'monthly');
const unitWord = (p: Partial<SubscriptionPlan> | undefined) => (p?.unit === 'revisit' ? 'زيارة مراجعة' : 'تقرير');

interface PlatformAdminConsoleProps {
  adminUid: string;
  plans: SubscriptionPlan[];
  offers: PromoOffer[];
  billingSettings: PlatformBillingSettings | null;
  notesLibrary: NotesLibraryData;
  onToast: (msg: string) => void;
}

export const PlatformAdminConsole: React.FC<PlatformAdminConsoleProps> = ({
  adminUid,
  plans,
  offers,
  billingSettings,
  notesLibrary,
  onToast,
}) => {
  const [tab, setTab] = useState<'payments' | 'plans' | 'offers' | 'users' | 'issued_reports' | 'identity_requests' | 'library' | 'bank' | 'media_move' | 'feedback'>('payments');
  const [payments, setPayments] = useState<PaymentRequest[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [identityRequests, setIdentityRequests] = useState<ProfileChangeRequest[]>([]);

  // Issued reports inspection & locked client/property override state
  const [selectedReportWsId, setSelectedReportWsId] = useState<string>('');
  const [wsReports, setWsReports] = useState<InspectionReport[]>([]);
  const [loadingWsReports, setLoadingWsReports] = useState(false);
  const [editingLockedReport, setEditingLockedReport] = useState<InspectionReport | null>(null);
  const [lockedReportForm, setLockedReportForm] = useState({
    title: '',
    propertyType: PROPERTY_TYPES[0],
    city: SAUDI_CITIES[0],
    district: '',
    deedNumber: '',
    buildingAgeYears: 0,
    areaSqm: 0,
    clientName: '',
    clientPhone: '',
    inspectionDate: '',
  });
  const [savingLockedReport, setSavingLockedReport] = useState(false);

  // Notes Library Excel upload state
  const libraryFileInputRef = useRef<HTMLInputElement | null>(null);
  const [libraryPreview, setLibraryPreview] = useState<ParsedLibraryPreview | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [savingLibrary, setSavingLibrary] = useState(false);

  // Plan form
  const [editingPlan, setEditingPlan] = useState<Partial<SubscriptionPlan> | null>(null);
  const [planFeaturesText, setPlanFeaturesText] = useState('');

  const catalog = readCatalog(plans);
  const [busy, setBusy] = useState(false);
  /** One admin action at a time, with its result or its error in words. */
  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      onToast(done);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر تنفيذ العملية');
    } finally {
      setBusy(false);
    }
  };
  const sampleIban = (billingSettings?.iban || DEFAULT_BILLING_SETTINGS.iban).replace(/\s/g, '') === DEFAULT_BILLING_SETTINGS.iban;

  const launchPlans = () => {
    const stopped = plans.filter((p) => p.active && !LAUNCH_PLANS.some((x) => x.id === p.id)).map((p) => p.name);
    const ok = window.confirm(
      [
        'تفعيل الباقتين على الموقع الآن؟',
        LAUNCH_PLANS.map((p) => `${p.name}: ${p.priceSar} ريال`).join('\n'),
        stopped.length ? `تتوقف عن البيع: ${stopped.join('، ')}` : '',
        'تُقفل مزايا «محترف» على من ليس مشتركًا فيها، ويبدأ الشهر المجاني لكل حساب جديد.',
      ]
        .filter(Boolean)
        .join('\n\n')
    );
    if (ok) run(() => adminLaunchPlans(plans), 'تم تفعيل الباقتين');
  };

  const grantPlan = (ws: Workspace, tier: PlanTier) => {
    const reports = plans.find((p) => p.tier === tier)?.creditsIncluded ?? 0;
    if (window.confirm(`منح «${ws.name}» باقة «${TIER_LABEL[tier]}» لمدة 30 يومًا و${reports} تقارير؟`)) {
      run(() => adminGrantPlan(ws.id, tier, reports, plans), 'تم منح الباقة');
    }
  };

  // Offer form
  const [editingOffer, setEditingOffer] = useState<Partial<PromoOffer> | null>(null);

  // Edit locked engineer identity modal
  const [editingEngineer, setEditingEngineer] = useState<UserProfile | null>(null);
  const [engName, setEngName] = useState('');
  const [engSce, setEngSce] = useState('');
  const [engPhone, setEngPhone] = useState('');

  // Adjust workspace credits modal
  const [adjustingWs, setAdjustingWs] = useState<Workspace | null>(null);
  const [creditDelta, setCreditDelta] = useState('5');
  const [creditReason, setCreditReason] = useState('رصيد إضافي من إدارة المنصة');

  // Bank settings form
  const [bankForm, setBankForm] = useState<Omit<PlatformBillingSettings, 'updatedAt'>>({
    bankName: billingSettings?.bankName || DEFAULT_BILLING_SETTINGS.bankName,
    accountHolder: billingSettings?.accountHolder || DEFAULT_BILLING_SETTINGS.accountHolder,
    iban: billingSettings?.iban || DEFAULT_BILLING_SETTINGS.iban,
    accountNumber: billingSettings?.accountNumber || DEFAULT_BILLING_SETTINGS.accountNumber || '',
    transferInstructions: billingSettings?.transferInstructions || DEFAULT_BILLING_SETTINGS.transferInstructions || '',
    onlineGatewayEnabled: billingSettings?.onlineGatewayEnabled || false,
  });

  useEffect(() => {
    if (billingSettings) {
      setBankForm({
        bankName: billingSettings.bankName,
        accountHolder: billingSettings.accountHolder,
        iban: billingSettings.iban,
        accountNumber: billingSettings.accountNumber || '',
        transferInstructions: billingSettings.transferInstructions || '',
        onlineGatewayEnabled: Boolean(billingSettings.onlineGatewayEnabled),
      });
    }
  }, [billingSettings]);

  useEffect(() => {
    const unsub1 = onSnapshot(
      query(collection(db, 'paymentRequests'), limit(100)),
      (snap) => setPayments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRequest, 'id'>) }))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'paymentRequests')
    );
    const unsub2 = onSnapshot(
      query(collection(db, 'users'), limit(100)),
      (snap) => setUsers(snap.docs.map((d) => d.data() as UserProfile)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );
    const unsub3 = onSnapshot(
      query(collection(db, 'workspaces'), limit(100)),
      (snap) => setWorkspaces(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Workspace, 'id'>) }))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'workspaces')
    );
    const unsub4 = onSnapshot(
      query(collection(db, 'profileChangeRequests'), limit(100)),
      (snap) =>
        setIdentityRequests(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProfileChangeRequest, 'id'>) }))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'profileChangeRequests')
    );
    return () => {
      unsub1();
      unsub2();
      unsub3();
      unsub4();
    };
  }, []);

  useEffect(() => {
    if (tab !== 'issued_reports') return;
    const targetWs = selectedReportWsId || workspaces[0]?.id || '';
    if (!targetWs) return;
    if (targetWs !== selectedReportWsId) {
      setSelectedReportWsId(targetWs);
      return;
    }
    let active = true;
    setLoadingWsReports(true);
    adminFetchWorkspaceReports(targetWs)
      .then((list) => {
        if (active) setWsReports(list);
      })
      .catch(() => {
        if (active) setWsReports([]);
      })
      .finally(() => {
        if (active) setLoadingWsReports(false);
      });
    return () => {
      active = false;
    };
  }, [tab, selectedReportWsId, workspaces]);

  const pendingPaymentsCount = payments.filter((p) => p.status === 'pending').length;
  const pendingIdentityCount = identityRequests.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-[#0F5C4D] mb-1">
            <Shield className="w-3.5 h-3.5" />
            <span>صلاحية مالك المنصة الحصرية (محمية خادمياً)</span>
          </div>
          <h1 className="text-2xl font-display font-bold text-[#0F172A]">لوحة إدارة منصة مدوّن</h1>
          <p className="text-sm text-[#475569] mt-1">
            إدارة المستخدمين وهوياتهم المقفلة، التقارير الصادرة، الباقات والأسعار، العروض، وتأكيد الحوالات البنكية بدون أي برمجة.
          </p>
        </div>
      </div>

      {/* Admin Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E8F0] rounded-2xl overflow-x-auto">
        {(
          [
            { id: 'payments', label: `تأكيد الحوالات (${pendingPaymentsCount})`, icon: Landmark },
            { id: 'plans', label: 'الباقات والأسعار', icon: Package },
            { id: 'offers', label: 'العروض وأكواد الخصم', icon: Tag },
            { id: 'users', label: `المهندسون والحسابات (${users.length})`, icon: Users },
            { id: 'issued_reports', label: 'التقارير الصادرة', icon: FileText },
            { id: 'identity_requests', label: `طلبات تعديل الهوية (${pendingIdentityCount})`, icon: UserCog },
            { id: 'library', label: 'قاموس الملاحظات (Excel)', icon: BookOpen },
            { id: 'bank', label: 'إعدادات الحساب البنكي', icon: Landmark },
            { id: 'media_move', label: 'نقل الصور للتخزين الجديد', icon: Upload },
            { id: 'feedback', label: 'آراء المهندسين', icon: Star },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'media_move' && <MediaMoveToR2Panel />}
      {tab === 'feedback' && <AdminFeedbackPanel onToast={onToast} />}

      {/* TAB 1: BANK TRANSFER APPROVALS */}
      {tab === 'payments' && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] text-sm font-display font-semibold text-[#0F172A]">
            طلبات تأكيد الحوالات البنكية ({payments.length})
          </div>
          {payments.length === 0 ? (
            <div className="p-12 text-center text-xs text-[#64748B]">لا توجد طلبات حوالة بنكية حالياً.</div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {payments.map((p) => {
                const matchedPlan = plans.find((pl) => pl.id === p.planId);
                const cleanCode = (p.offerCode || '').trim().toUpperCase();
                const matchedOffer = cleanCode
                  ? offers.find((o) => o.code.trim().toUpperCase() === cleanCode)
                  : undefined;
                const authCheck = computeAuthoritativePaymentFromCatalog(p, matchedPlan, matchedOffer);
                const hasMismatch = !authCheck.planFound || authCheck.creditsMismatch || authCheck.priceMismatch;

                return (
                  <div key={p.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1.5 text-xs flex-1 min-w-[260px]">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#0F172A]">{p.workspaceName || p.workspaceId}</span>
                        <span className="text-[#64748B]">· {p.userName}</span>
                      </div>
                      <div className="text-[#334155]">
                        الباقة المعتمدة: <strong>{authCheck.planFound ? authCheck.planName : p.planName}</strong> (+
                        <span className="font-mono font-bold text-[#0F5C4D]">
                          {authCheck.planFound ? authCheck.authoritativeCredits : p.creditsToAdd}
                        </span>{' '}
                        {unitWord(matchedPlan)}) · المبلغ المطلوب:{' '}
                        <strong className="font-mono text-[#0F5C4D]">{p.finalPriceSar} ر.س</strong>
                        {p.offerCode ? ` · كود ${p.offerCode}` : ''}
                      </div>
                      <div className="text-[#64748B] font-mono">
                        المرجع: {p.transferReference} · البنك: {p.senderBank || '—'} · المحوّل: {p.senderName || '—'}
                      </div>
                      {authCheck.offerNote && (
                        <div className="text-[11px] text-[#0F5C4D]">{authCheck.offerNote}</div>
                      )}
                      {p.receiptNote && <div className="text-[#475569]">ملاحظة: {p.receiptNote}</div>}

                      {hasMismatch && p.status === 'pending' && (
                        <div className="mt-2 p-2.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/35 text-[#991B1B] flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                          <div className="space-y-0.5 text-[11px]">
                            <div className="font-bold">تنبيه تعارض بين بيانات الطلب والباقة الفعلية:</div>
                            {!authCheck.planFound ? (
                              <div>الباقة ({p.planId}) غير موجودة في قاعدة البيانات — يرجى المراجعة أو الرفض.</div>
                            ) : (
                              <>
                                {authCheck.creditsMismatch && (
                                  <div>
                                    الرصيد في الطلب (<span className="font-mono font-bold">{p.creditsToAdd}</span>) يختلف عن رصيد الباقة المعتمد (<span className="font-mono font-bold">{authCheck.authoritativeCredits}</span>). عند الاعتماد سيُضاف <span className="font-mono font-bold">{authCheck.authoritativeCredits}</span> فقط من قاعدة البيانات.
                                  </div>
                                )}
                                {authCheck.priceMismatch && (
                                  <div>
                                    السعر في الطلب (<span className="font-mono font-bold">{p.finalPriceSar} ر.س</span>) يختلف عن السعر المتوقع (<span className="font-mono font-bold">{authCheck.expectedFinalPriceSar} ر.س</span>) — تأكد من قيمة الحوالة الفعلية في حسابك البنكي قبل الاعتماد.
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {p.status === 'pending' ? (
                        <>
                          <button
                            type="button"
                            disabled={!authCheck.planFound}
                            onClick={async () => {
                              try {
                                const res = await adminApproveBankTransfer(p, adminUid, 'تم التحقق من الحوالة وتفعيل الرصيد');
                                onToast(
                                  res.mismatch
                                    ? `تم الاعتماد وإضافة ${res.grantedCredits} تقرير (وفق الباقة الفعلية بدلاً من ${res.requestedCredits})`
                                    : `تم تأكيد الحوالة وإضافة ${res.grantedCredits} تقرير للمساحة`
                                );
                              } catch (err) {
                                onToast(err instanceof Error ? err.message : 'تعذر اعتماد الحوالة');
                              }
                            }}
                            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] disabled:opacity-40"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              تأكيد (+{authCheck.planFound ? authCheck.authoritativeCredits : '؟'} رصيد)
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await adminRejectBankTransfer(p.id, 'لم يتم العثور على الحوالة — يرجى مراجعة رقم المرجع');
                              onToast('تم رفض طلب الحوالة');
                            }}
                            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DC2626]/30 text-[#DC2626] text-xs font-medium hover:bg-[#FEF2F2]"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>رفض</span>
                          </button>
                        </>
                      ) : (
                        <span
                          className={`text-xs font-semibold ${
                            p.status === 'approved' ? 'text-[#16A34A]' : 'text-[#DC2626]'
                          }`}
                        >
                          {p.status === 'approved' ? 'تم التأكيد والتفعيل' : 'مرفوض'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PLANS & PRICING */}
      {tab === 'plans' && (
        <div className="space-y-4">
          {!catalog.live && (
            <div className="bg-white border border-[#0F5C4D] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="text-xs text-[#475569] leading-relaxed max-w-2xl">
                <h2 className="text-sm font-display font-semibold text-[#0F172A]">باقتا «انطلاقة» و«محترف» جاهزتان وغير مفعّلتين</h2>
                <p>
                  {LAUNCH_PLANS.map((p) => `${p.name} ${p.priceSar} ريال`).join('، ')}. عند التفعيل تتوقف الباقات الحالية عن البيع ولا تُحذف.
                </p>
                {sampleIban && (
                  <p className="text-[#B91C1C] font-medium">رقم الآيبان المحفوظ رقم مثال. ضع رقمك من «إعدادات البنك» قبل التفعيل.</p>
                )}
              </div>
              <button
                type="button"
                disabled={busy || sampleIban}
                onClick={launchPlans}
                className="px-5 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] disabled:opacity-50"
              >
                تفعيل الباقتين
              </button>
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setEditingPlan({
                  id: '',
                  name: '',
                  audience: '',
                  priceSar: 249,
                  billingPeriod: 'monthly',
                  creditsIncluded: 12,
                  maxMembers: 1,
                  active: true,
                  sortOrder: plans.length + 1,
                });
                setPlanFeaturesText('12 تقرير فحص\nإعادة إصدار مجانية\nبوابة عميل + رمز QR');
              }}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء باقة جديدة</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {plans.map((p) => (
              <div key={p.id} className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className={p.active ? 'text-[#16A34A] font-medium' : 'text-[#94A3B8]'}>
                      {p.active ? 'مفعّلة' : 'موقوفة'}
                    </span>
                    <span className="font-mono text-[#64748B]">{PLAN_KINDS.find((k) => k.id === planKind(p))?.label}</span>
                  </div>
                  <h3 className="text-base font-display font-bold text-[#0F172A]">{p.name}</h3>
                  <div className="text-xl font-mono font-bold text-[#0F5C4D]">{p.priceSar} ر.س</div>
                  <div className="text-xs text-[#475569] font-mono">
                    {p.creditsIncluded} {unitWord(p)}
                    {p.priceNote ? ` · ${p.priceNote}` : ''}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-[#E2E8F0]">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPlan(p);
                      setPlanFeaturesText((p.features || []).join('\n'));
                    }}
                    className="text-xs font-medium text-[#0F5C4D] hover:underline"
                  >
                    تعديل الباقة
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await adminDeletePlan(p.id);
                      onToast('تم حذف الباقة');
                    }}
                    className="p-1.5 text-[#64748B] hover:text-[#DC2626]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: OFFERS & PROMO CODES */}
      {tab === 'offers' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                const defaultPlan = plans.find((p) => p.billingPeriod === 'monthly') || plans[0];
                setEditingOffer({
                  id: '',
                  code: 'LAUNCH20',
                  title: 'عرض الإطلاق للمهندسين',
                  discountType: 'percent',
                  value: 20,
                  maxUses: 100,
                  usedCount: 0,
                  expiresAt: '',
                  planIds: defaultPlan ? [defaultPlan.id] : [],
                  active: true,
                });
              }}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء عرض / كود خصم</span>
            </button>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
            {offers.length === 0 ? (
              <div className="p-12 text-center text-xs text-[#64748B]">لا توجد عروض مسجلة بعد.</div>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {offers.map((o) => {
                  const appliedPlanNames = (o.planIds || [])
                    .map((pid) => plans.find((p) => p.id === pid)?.name || pid)
                    .filter(Boolean);
                  return (
                  <div key={o.id} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-sm text-[#0F5C4D]">{o.code}</span>
                        <span className="font-semibold text-[#0F172A]">{o.title}</span>
                      </div>
                      <div className="text-[#64748B] mt-0.5">
                        القيمة:{' '}
                        <strong className="font-mono text-[#0F172A]">
                          {o.discountType === 'percent'
                            ? `${o.value}% خصم`
                            : o.discountType === 'fixed'
                            ? `${o.value} ر.س خصم`
                            : `+${o.value} تقارير مجانية`}
                        </strong>{' '}
                        · الاستخدام: <span className="font-mono">{o.usedCount}/{o.maxUses}</span>
                        {o.expiresAt ? ` · ينتهي ${o.expiresAt}` : ''}
                        {' · ينطبق على: '}
                        <span className="text-[#0F172A] font-medium">
                          {appliedPlanNames.length > 0 ? appliedPlanNames.join('، ') : 'غير محدد'}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setEditingOffer(o)}
                        className="text-[#0F5C4D] font-medium hover:underline"
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await adminDeleteOffer(o.id);
                          onToast('تم حذف العرض');
                        }}
                        className="text-[#DC2626] hover:underline"
                      >
                        حذف
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: USERS & WORKSPACES (INCLUDING LOCKED IDENTITY OVERRIDE & CREDIT ADJUSTMENT) */}
      {tab === 'users' && (
        <div className="space-y-6">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] text-sm font-display font-semibold text-[#0F172A]">
              المهندسون المسجلون (صلاحية تعديل الهوية المقفلة)
            </div>
            <div className="divide-y divide-[#E2E8F0]">
              {users.map((u) => (
                <div key={u.uid} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div>
                    <div className="text-sm font-semibold text-[#0F172A] flex items-center gap-1.5">
                      <span>{u.fullName}</span>
                      <Lock className="w-3 h-3 text-[#94A3B8]" />
                    </div>
                    <div className="text-[#64748B] mt-0.5">
                      عضوية الهيئة: <strong className="font-mono text-[#0F5C4D]">{u.sceNumber}</strong> · جوال:{' '}
                      <span className="font-mono">{u.phone}</span> · {u.email}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingEngineer(u);
                      setEngName(u.fullName);
                      setEngSce(u.sceNumber);
                      setEngPhone(u.phone);
                    }}
                    className="px-3.5 py-1.5 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F1F4F6]"
                  >
                    تعديل الهوية المقفلة
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] text-sm font-display font-semibold text-[#0F172A]">
              أرصدة المهندسين ({workspaces.length})
            </div>
            <div className="divide-y divide-[#E2E8F0]">
              {workspaces.map((ws) => {
                const account = accountPlan(ws, catalog, Date.now());
                return (
                <div key={ws.id} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div>
                    <div className="text-sm font-semibold text-[#0F172A]">{ws.name}</div>
                    <div className="text-[#64748B] mt-0.5">
                      {planLabel(ws, account)}
                      {catalog.live && account.tier ? ` حتى ${formatExpiryDate(account.expiresAtMs)}` : ''} · التقارير:{' '}
                      <strong className="font-mono text-[#0F5C4D]">{account.usableCredits}</strong>
                      {catalog.revisitPriceSar > 0 && (
                        <>
                          {' '}
                          · زيارات المراجعة: <strong className="font-mono text-[#0F5C4D]">{account.revisitCredits}</strong>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                  {catalog.live && (
                    <>
                      {(['basic', 'pro'] as PlanTier[]).map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          disabled={busy}
                          onClick={() => grantPlan(ws, tier)}
                          className="px-3.5 py-1.5 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F1F4F6] disabled:opacity-50"
                        >
                          منح «{TIER_LABEL[tier]}» 30 يومًا
                        </button>
                      ))}
                      {account.tier && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(`إنهاء باقة «${ws.name}» الآن؟ تنتهي تقارير الباقة غير المستخدمة، وتبقى التقارير الإضافية.`)) {
                              run(() => adminEndPlan(ws.id), 'تم إنهاء الباقة');
                            }
                          }}
                          className="px-3.5 py-1.5 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                        >
                          إنهاء الباقة
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setAdjustingWs(ws);
                      setCreditDelta('5');
                      setCreditReason('رصيد إضافي من مالك المنصة');
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
                  >
                    تعديل الرصيد
                  </button>
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4.5: ISSUED REPORTS — PLATFORM OWNER LOCKED CLIENT/PROPERTY OVERRIDE */}
      {tab === 'issued_reports' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-display font-semibold text-[#0F172A] flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-[#0F5C4D]" />
                <span>تعديل بيانات العميل والعقار المقفلة في التقارير الصادرة</span>
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                بعد أول إصدار تُقفل بيانات العميل والعقار على المهندس، ولا يمكن تصحيحها إلا من هنا مع مزامنة التقرير العام تلقائياً.
              </p>
            </div>
            <select
              value={selectedReportWsId}
              onChange={(e) => setSelectedReportWsId(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium min-w-[220px]"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
            {loadingWsReports ? (
              <div className="p-10 text-center text-xs text-[#64748B]">جاري تحميل تقارير المهندس...</div>
            ) : wsReports.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#64748B]">لا توجد تقارير في هذه المساحة بعد.</div>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {wsReports.map((rep) => (
                  <div key={rep.id} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#0F172A]">{rep.title}</span>
                        {rep.creditConsumed ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FFFBEB] border border-[#F59E0B]/40 text-[#B45309] text-[10px] font-semibold">
                            <Lock className="w-2.5 h-2.5" />
                            <span>صادر ومقفل (إصدار {rep.revisionNumber})</span>
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-[#F1F4F6] text-[#64748B] text-[10px]">مسودة</span>
                        )}
                      </div>
                      <div className="text-[#475569]">
                        العميل: <strong>{rep.clientName || '—'}</strong> · {rep.propertyType || '—'} · {rep.city || '—'}{' '}
                        {rep.district ? `— ${rep.district}` : ''} · صك:{' '}
                        <span className="font-mono">{rep.deedNumber || '—'}</span>
                      </div>
                      {rep.verifyCode && (
                        <div className="text-[11px] font-mono text-[#0F5C4D]">رمز التحقق: {rep.verifyCode}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingLockedReport(rep);
                        setLockedReportForm({
                          title: rep.title || '',
                          propertyType: rep.propertyType || PROPERTY_TYPES[0],
                          city: rep.city || SAUDI_CITIES[0],
                          district: rep.district || '',
                          deedNumber: rep.deedNumber || '',
                          buildingAgeYears: rep.buildingAgeYears || 0,
                          areaSqm: rep.areaSqm || 0,
                          clientName: rep.clientName || '',
                          clientPhone: rep.clientPhone || '',
                          inspectionDate: rep.inspectionDate || '',
                        });
                      }}
                      className="px-3.5 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F1F4F6]"
                    >
                      تعديل بيانات العميل والعقار
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: ENGINEER IDENTITY CHANGE REQUESTS */}
      {tab === 'identity_requests' && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] text-sm font-display font-semibold text-[#0F172A]">
            طلبات المهندسين لتعديل بيانات الهوية المقفلة
          </div>
          {identityRequests.length === 0 ? (
            <div className="p-12 text-center text-xs text-[#64748B]">لا توجد طلبات تعديل هوية حالياً.</div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {identityRequests.map((req) => (
                <div key={req.id} className="p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-[#0F172A]">{req.userEmail}</div>
                    <div className="text-[#64748B]">
                      الحالي: {req.currentFullName} · عضوية {req.currentSceNumber} · {req.currentPhone}
                    </div>
                    <div className="text-[#0F5C4D] font-medium">
                      المطلوب: {req.requestedFullName} · عضوية {req.requestedSceNumber} · {req.requestedPhone}
                    </div>
                    {req.reason && <div className="text-[#334155]">السبب: {req.reason}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    {req.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await adminUpdateEngineerIdentity(
                              req.userId,
                              {
                                fullName: req.requestedFullName,
                                sceNumber: req.requestedSceNumber,
                                phone: req.requestedPhone,
                              },
                              req.id
                            );
                            onToast('تم اعتماد وتحديث بيانات المهندس بنجاح');
                          }}
                          className="px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
                        >
                          اعتماد وتحديث البيانات
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await adminRejectIdentityChangeRequest(req.id, 'يرجى التأكد من صحة البيانات المرفقة');
                            onToast('تم رفض طلب التعديل');
                          }}
                          className="px-3.5 py-2 rounded-xl border border-[#DC2626]/30 text-[#DC2626] text-xs font-medium"
                        >
                          رفض
                        </button>
                      </>
                    ) : (
                      <span className={req.status === 'approved' ? 'text-[#16A34A] font-semibold' : 'text-[#DC2626] font-semibold'}>
                        {req.status === 'approved' ? 'مقبول' : 'مرفوض'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: NOTES LIBRARY EXCEL IMPORT / EXPORT */}
      {tab === 'library' && (
        <div className="space-y-5 max-w-4xl">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-display font-bold text-[#0F172A] flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-[#0F5C4D]" />
                  <span>إدارة قاموس الملاحظات الهندسية (Excel)</span>
                </h2>
                <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                  يمكنك تنزيل القاموس الحالي كملف Excel وتعديله أو إضافة ملاحظات جديدة، ثم رفع الملف المحدّث لتحديث قاموس الملاحظات لجميع المهندسين فورياً.
                </p>
              </div>
              <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-[#F1F4F6] text-[#334155]">
                الإصدار: {notesLibrary.version}
              </span>
            </div>

            {/* Current Stats */}
            <div className="grid grid-cols-3 gap-3">
              <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
                <div className="text-[11px] text-[#64748B]">أنواع الفراغات</div>
                <div className="text-2xl font-mono font-bold text-[#0F172A] mt-1">{notesLibrary.spaceTypes.length}</div>
              </div>
              <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
                <div className="text-[11px] text-[#64748B]">المكوّنات الهندسية</div>
                <div className="text-2xl font-mono font-bold text-[#0F5C4D] mt-1">{notesLibrary.components.length}</div>
              </div>
              <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
                <div className="text-[11px] text-[#64748B]">إجمالي الملاحظات</div>
                <div className="text-2xl font-mono font-bold text-[#0F172A] mt-1">{countLibraryFindings(notesLibrary)}</div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  exportNotesLibraryToExcel(notesLibrary);
                  onToast('تم تنزيل ملف Excel لقاموس الملاحظات الحالي');
                }}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold hover:bg-[#0B463B]"
              >
                <Download className="w-4 h-4" />
                <span>تنزيل القاموس الحالي (Excel)</span>
              </button>

              <button
                type="button"
                onClick={() => libraryFileInputRef.current?.click()}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#CBD5E1] bg-white text-[#0F172A] text-xs font-semibold hover:bg-[#F1F4F6]"
              >
                <Upload className="w-4 h-4" />
                <span>رفع ملف Excel / CSV / JSON محدّث</span>
              </button>

              <input
                ref={libraryFileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setLibraryError(null);
                  try {
                    const preview = await parseNotesLibraryFromFile(file, notesLibrary);
                    setLibraryPreview(preview);
                  } catch (err) {
                    setLibraryPreview(null);
                    setLibraryError(err instanceof Error ? err.message : 'تعذر قراءة الملف المرفق.');
                  }
                }}
              />

              <button
                type="button"
                disabled={savingLibrary}
                onClick={async () => {
                  setSavingLibrary(true);
                  try {
                    await adminResetNotesLibrary(adminUid);
                    setLibraryPreview(null);
                    setLibraryError(null);
                    onToast('تمت استعادة المكتبة الافتراضية (v5) بنجاح');
                  } catch {
                    onToast('تعذر استعادة المكتبة الافتراضية');
                  } finally {
                    setSavingLibrary(false);
                  }
                }}
                className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8F9FA]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>استعادة المكتبة الافتراضية (v5)</span>
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] text-[11px] text-[#475569] leading-relaxed">
              <strong className="text-[#0F172A]">أعمدة ورقة «الملاحظات» المدعومة:</strong> المكوّن، الاسم المختصر (اختياري، يظهر على الزر فقط)، عنوان الملاحظة، القسم (إنشائي / معماري / كهرباء / سباكة)، نوع الإجراء (طارئ / لازم / تكميلي)، نوع الملاحظة (عيب / خلل / نقص)، الوصف، التوصية، المرجع (اختياري). وورقة اختيارية «أنواع الفراغات» لربط نوع الفراغ بالمكوّن.
            </div>

            {libraryError && (
              <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-xs text-[#DC2626] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{libraryError}</span>
              </div>
            )}

            {libraryPreview && (
              <div className="p-5 rounded-2xl bg-[#ECFDF5]/60 border border-[#0F5C4D]/30 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-display font-bold text-[#0F172A]">
                      معاينة الملف قبل الاستبدال
                    </div>
                    <div className="text-xs text-[#334155] mt-0.5">
                      تم قراءة <strong className="font-mono">{libraryPreview.spaceTypesCount}</strong> أنواع فراغات ·{' '}
                      <strong className="font-mono">{libraryPreview.componentsCount}</strong> مكوّن ·{' '}
                      <strong className="font-mono">{libraryPreview.findingsCount}</strong> ملاحظة.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLibraryPreview(null)}
                    className="p-1.5 rounded-lg text-[#64748B] hover:bg-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {libraryPreview.warnings.length > 0 && (
                  <div className="space-y-1 text-[11px] text-[#B45309] bg-[#FFFBEB] border border-[#F59E0B]/30 rounded-xl p-3">
                    {libraryPreview.warnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}

                <div className="max-h-48 overflow-y-auto bg-white border border-[#E2E8F0] rounded-xl divide-y divide-[#E2E8F0] text-xs">
                  {libraryPreview.library.components.slice(0, 10).map((c) => (
                    <div key={c.component} className="px-3.5 py-2 flex items-center justify-between">
                      <span className="font-semibold text-[#0F172A]">{c.component}</span>
                      <span className="font-mono text-[#64748B]">{c.findings.length} ملاحظة</span>
                    </div>
                  ))}
                  {libraryPreview.library.components.length > 10 && (
                    <div className="px-3.5 py-2 text-[11px] text-[#64748B]">
                      وعدد {libraryPreview.library.components.length - 10} مكوّن إضافي...
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setLibraryPreview(null)}
                    className="px-4 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#334155]"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    disabled={savingLibrary}
                    onClick={async () => {
                      setSavingLibrary(true);
                      try {
                        await adminSaveNotesLibrary(libraryPreview.library, adminUid);
                        setLibraryPreview(null);
                        onToast(`تم تحديث قاموس الملاحظات بنجاح (${libraryPreview.findingsCount} ملاحظة)`);
                      } catch {
                        onToast('تعذر حفظ القاموس الجديد في قاعدة البيانات');
                      } finally {
                        setSavingLibrary(false);
                      }
                    }}
                    className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold hover:bg-[#0B463B] disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{savingLibrary ? 'جاري النشر...' : 'اعتماد واستبدال القاموس للجميع'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 7: BANK ACCOUNT SETTINGS */}
      {tab === 'bank' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await adminSaveBillingSettings(bankForm);
            onToast('تم تحديث إعدادات الحساب البنكي للمنصة');
          }}
          className="bg-white border border-[#E2E8F0] rounded-2xl p-6 max-w-2xl space-y-4"
        >
          <h2 className="text-base font-display font-bold text-[#0F172A]">إعدادات الحساب البنكي وبوابة الدفع</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">اسم البنك</label>
              <input
                required
                type="text"
                value={bankForm.bankName}
                onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">اسم المستفيد</label>
              <input
                required
                type="text"
                value={bankForm.accountHolder}
                onChange={(e) => setBankForm({ ...bankForm, accountHolder: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">رقم الآيبان (IBAN)</label>
              <input
                required
                type="text"
                dir="ltr"
                value={bankForm.iban}
                onChange={(e) => setBankForm({ ...bankForm, iban: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">رقم الحساب</label>
              <input
                type="text"
                dir="ltr"
                value={bankForm.accountNumber || ''}
                onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">تعليمات التحويل الظاهرة للمشتركين</label>
            <textarea
              rows={3}
              value={bankForm.transferInstructions || ''}
              onChange={(e) => setBankForm({ ...bankForm, transferInstructions: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-xs"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
          >
            حفظ إعدادات الدفع
          </button>
        </form>
      )}

      {/* Plan Editor Modal */}
      {editingPlan && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-[#0F172A]">إعداد الباقة</h3>
              <button type="button" onClick={() => setEditingPlan(null)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await adminSavePlan({
                  id: editingPlan.id || '',
                  name: editingPlan.name || '',
                  audience: editingPlan.audience || '',
                  priceSar: Number(editingPlan.priceSar) || 0,
                  billingPeriod: (editingPlan.billingPeriod as 'monthly' | 'pack') || 'monthly',
                  creditsIncluded: Number(editingPlan.creditsIncluded) || 1,
                  maxMembers: editingPlan.maxMembers || 1,
                  tier: editingPlan.tier,
                  unit: editingPlan.unit,
                  priceNote: editingPlan.priceNote,
                  freeRevisits: editingPlan.freeRevisits,
                  startsAt: editingPlan.startsAt,
                  features: planFeaturesText
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean),
                  active: editingPlan.active !== false,
                  sortOrder: Number(editingPlan.sortOrder) || 1,
                });
                setEditingPlan(null);
                onToast('تم حفظ الباقة');
              }}
              className="space-y-3"
            >
              <input
                required
                placeholder="اسم الباقة"
                value={editingPlan.name || ''}
                onChange={(e) => setEditingPlan({ ...editingPlan, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm"
              />
              <input
                placeholder="الفئة المستهدفة"
                value={editingPlan.audience || ''}
                onChange={(e) => setEditingPlan({ ...editingPlan, audience: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-[#64748B]">السعر (ر.س)</label>
                  <input
                    type="number"
                    dir="ltr"
                    value={editingPlan.priceSar ?? 0}
                    onChange={(e) => setEditingPlan({ ...editingPlan, priceSar: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-[#64748B]">{editingPlan.unit === 'revisit' ? 'عدد الزيارات' : 'عدد التقارير'}</label>
                  <input
                    type="number"
                    dir="ltr"
                    value={editingPlan.creditsIncluded ?? 1}
                    onChange={(e) => setEditingPlan({ ...editingPlan, creditsIncluded: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="نوع الباقة"
                  value={planKind(editingPlan)}
                  onChange={(e) => setEditingPlan({ ...editingPlan, ...PLAN_KINDS.find((k) => k.id === e.target.value)!.set })}
                  className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white"
                >
                  {PLAN_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-2 text-xs px-2">
                  <input
                    type="checkbox"
                    checked={editingPlan.active !== false}
                    onChange={(e) => setEditingPlan({ ...editingPlan, active: e.target.checked })}
                    className="accent-[#0F5C4D]"
                  />
                  <span>باقة نشطة</span>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-[#64748B]">عبارة بجانب السعر (اختياري)</label>
                  <input
                    value={editingPlan.priceNote || ''}
                    placeholder="سعر الإطلاق"
                    onChange={(e) => setEditingPlan({ ...editingPlan, priceNote: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                </div>
                {editingPlan.tier === 'pro' && (
                  <div>
                    <label className="text-[11px] text-[#64748B]">زيارات مراجعة مجانية لكل تقرير</label>
                    <input
                      type="number"
                      min={0}
                      dir="ltr"
                      value={editingPlan.freeRevisits ?? 0}
                      onChange={(e) => setEditingPlan({ ...editingPlan, freeRevisits: Number(e.target.value) })}
                      className="w-full px-2.5 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono"
                    />
                  </div>
                )}
              </div>
              <div>
                <label className="text-[11px] text-[#64748B]">المزايا (سطر لكل ميزة)</label>
                <textarea
                  rows={4}
                  value={planFeaturesText}
                  onChange={(e) => setPlanFeaturesText(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditingPlan(null)} className="px-4 py-2 rounded-xl border text-xs">
                  إلغاء
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium">
                  حفظ الباقة
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Offer Editor Modal */}
      {editingOffer && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-[#0F172A]">إعداد العرض / كود الخصم</h3>
              <button type="button" onClick={() => setEditingOffer(null)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const selectedPlanIds = Array.isArray(editingOffer.planIds) ? editingOffer.planIds : [];
                if (plans.length > 0 && selectedPlanIds.length === 0) {
                  onToast('اختر باقة واحدة على الأقل في حقل «ينطبق على»');
                  return;
                }
                await adminSaveOffer({
                  id: editingOffer.id || '',
                  code: editingOffer.code || '',
                  title: editingOffer.title || '',
                  discountType: (editingOffer.discountType as PromoOffer['discountType']) || 'percent',
                  value: Number(editingOffer.value) || 10,
                  maxUses: Number(editingOffer.maxUses) || 100,
                  usedCount: Number(editingOffer.usedCount) || 0,
                  expiresAt: editingOffer.expiresAt || '',
                  planIds: selectedPlanIds,
                  active: editingOffer.active !== false,
                });
                setEditingOffer(null);
                onToast('تم حفظ العرض بنجاح');
              }}
              className="space-y-3"
            >
              <input
                required
                dir="ltr"
                placeholder="CODE20"
                value={editingOffer.code || ''}
                onChange={(e) => setEditingOffer({ ...editingOffer, code: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left"
              />
              <input
                required
                placeholder="عنوان العرض"
                value={editingOffer.title || ''}
                onChange={(e) => setEditingOffer({ ...editingOffer, title: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={editingOffer.discountType || 'percent'}
                  onChange={(e) =>
                    setEditingOffer({ ...editingOffer, discountType: e.target.value as PromoOffer['discountType'] })
                  }
                  className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white"
                >
                  <option value="percent">نسبة خصم (%)</option>
                  <option value="fixed">مبلغ ثابت (ر.س)</option>
                  <option value="bonus_credits">تقارير إضافية مجانية</option>
                </select>
                <input
                  type="number"
                  dir="ltr"
                  value={editingOffer.value ?? 10}
                  onChange={(e) => setEditingOffer({ ...editingOffer, value: Number(e.target.value) })}
                  className="px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-[#64748B]">حد الاستخدام</label>
                  <input
                    type="number"
                    dir="ltr"
                    value={editingOffer.maxUses ?? 100}
                    onChange={(e) => setEditingOffer({ ...editingOffer, maxUses: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-[#64748B]">تاريخ الانتهاء</label>
                  <input
                    type="date"
                    dir="ltr"
                    value={editingOffer.expiresAt || ''}
                    onChange={(e) => setEditingOffer({ ...editingOffer, expiresAt: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-[#334155]">ينطبق على</label>
                {plans.length === 0 ? (
                  <div className="text-[11px] text-[#64748B] px-3 py-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA]">
                    لا توجد باقات متاحة حالياً.
                  </div>
                ) : (
                  <div className="max-h-36 overflow-y-auto rounded-xl border border-[#CBD5E1] divide-y divide-[#E2E8F0]">
                    {plans.map((pl) => {
                      const currentIds = Array.isArray(editingOffer.planIds) ? editingOffer.planIds : [];
                      const checked = currentIds.includes(pl.id);
                      return (
                        <label
                          key={pl.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-[#F8F9FA]"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const nextIds = e.target.checked
                                  ? Array.from(new Set([...currentIds, pl.id]))
                                  : currentIds.filter((id) => id !== pl.id);
                                setEditingOffer({ ...editingOffer, planIds: nextIds });
                              }}
                              className="w-4 h-4 rounded accent-[#0F5C4D] shrink-0"
                            />
                            <span className="font-medium text-[#0F172A] truncate">{pl.name}</span>
                          </span>
                          <span className="text-[11px] text-[#64748B] font-mono shrink-0">
                            {pl.priceSar} ر.س
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingOffer(null)} className="px-4 py-2 rounded-xl border text-xs">
                  إلغاء
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium">
                  حفظ العرض
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Locked Engineer Identity Modal (Platform Owner Exclusive) */}
      {editingEngineer && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-[#0F172A]">تعديل الهوية المقفلة للمهندس</h3>
              <button type="button" onClick={() => setEditingEngineer(null)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await adminUpdateEngineerIdentity(editingEngineer.uid, {
                  fullName: engName,
                  sceNumber: engSce,
                  phone: engPhone,
                });
                setEditingEngineer(null);
                onToast('تم تحديث بيانات المهندس بنجاح');
              }}
              className="space-y-3"
            >
              <div>
                <label className="text-xs text-[#334155]">الاسم الكامل</label>
                <input
                  required
                  value={engName}
                  onChange={(e) => setEngName(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-[#334155]">رقم عضوية الهيئة السعودية للمهندسين</label>
                <input
                  required
                  dir="ltr"
                  value={engSce}
                  onChange={(e) => setEngSce(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left"
                />
              </div>
              <div>
                <label className="text-xs text-[#334155]">رقم الجوال</label>
                <input
                  required
                  dir="ltr"
                  value={engPhone}
                  onChange={(e) => setEngPhone(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingEngineer(null)} className="px-4 py-2 rounded-xl border text-xs">
                  إلغاء
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium">
                  حفظ التعديل
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Adjust Workspace Credits Modal */}
      {adjustingWs && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-[#0F172A]">تعديل رصيد ({adjustingWs.name})</h3>
              <button type="button" onClick={() => setAdjustingWs(null)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await adminAdjustWorkspaceCredits(adjustingWs, Number(creditDelta) || 0, creditReason, adminUid);
                setAdjustingWs(null);
                onToast('تم تعديل رصيد المساحة وتوثيقه في السجل');
              }}
              className="space-y-3"
            >
              <div>
                <label className="text-xs text-[#334155]">قيمة التعديل (+ للإضافة، - للخصم)</label>
                <input
                  required
                  type="number"
                  dir="ltr"
                  value={creditDelta}
                  onChange={(e) => setCreditDelta(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left"
                />
              </div>
              <div>
                <label className="text-xs text-[#334155]">سبب التعديل (يظهر في السجل)</label>
                <input
                  required
                  value={creditReason}
                  onChange={(e) => setCreditReason(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAdjustingWs(null)} className="px-4 py-2 rounded-xl border text-xs">
                  إلغاء
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium">
                  تنفيذ التعديل
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Edit Locked Issued Report Client & Property Modal (Platform Owner Exclusive) */}
      {editingLockedReport && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-display font-bold text-[#0F172A]">تعديل البيانات المقفلة للتقرير</h3>
                {editingLockedReport.verifyCode && (
                  <div className="text-[11px] font-mono text-[#0F5C4D] mt-0.5">{editingLockedReport.verifyCode}</div>
                )}
              </div>
              <button type="button" onClick={() => setEditingLockedReport(null)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSavingLockedReport(true);
                try {
                  await adminUpdateLockedReportDetails(
                    editingLockedReport.workspaceId,
                    editingLockedReport.id,
                    editingLockedReport.verifyCode,
                    lockedReportForm
                  );
                  setWsReports((prev) =>
                    prev.map((r) =>
                      r.id === editingLockedReport.id ? { ...r, ...lockedReportForm } : r
                    )
                  );
                  setEditingLockedReport(null);
                  onToast('تم تحديث بيانات العميل والعقار في التقرير ومزامنتها');
                } catch {
                  onToast('تعذر حفظ تعديل بيانات التقرير');
                } finally {
                  setSavingLockedReport(false);
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="text-xs text-[#334155]">عنوان التقرير</label>
                <input
                  required
                  value={lockedReportForm.title}
                  onChange={(e) => setLockedReportForm({ ...lockedReportForm, title: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#334155]">نوع العقار</label>
                  <select
                    value={lockedReportForm.propertyType}
                    onChange={(e) => setLockedReportForm({ ...lockedReportForm, propertyType: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white"
                  >
                    {PROPERTY_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-[#334155]">المدينة</label>
                  <select
                    value={lockedReportForm.city}
                    onChange={(e) => setLockedReportForm({ ...lockedReportForm, city: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white"
                  >
                    {SAUDI_CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-[#334155]">الحي</label>
                  <input
                    value={lockedReportForm.district}
                    onChange={(e) => setLockedReportForm({ ...lockedReportForm, district: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#334155]">رقم الصك</label>
                  <input
                    dir="ltr"
                    value={lockedReportForm.deedNumber}
                    onChange={(e) => setLockedReportForm({ ...lockedReportForm, deedNumber: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#334155]">المساحة (م²)</label>
                  <input
                    type="number"
                    dir="ltr"
                    value={lockedReportForm.areaSqm}
                    onChange={(e) => setLockedReportForm({ ...lockedReportForm, areaSqm: Number(e.target.value) })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#334155]">عمر المبنى (سنوات)</label>
                  <input
                    type="number"
                    dir="ltr"
                    value={lockedReportForm.buildingAgeYears}
                    onChange={(e) => setLockedReportForm({ ...lockedReportForm, buildingAgeYears: Number(e.target.value) })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#334155]">اسم العميل</label>
                  <input
                    value={lockedReportForm.clientName}
                    onChange={(e) => setLockedReportForm({ ...lockedReportForm, clientName: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#334155]">جوال العميل</label>
                  <input
                    dir="ltr"
                    value={lockedReportForm.clientPhone}
                    onChange={(e) => setLockedReportForm({ ...lockedReportForm, clientPhone: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-[#334155]">تاريخ الفحص</label>
                <input
                  type="date"
                  dir="ltr"
                  value={lockedReportForm.inspectionDate}
                  onChange={(e) => setLockedReportForm({ ...lockedReportForm, inspectionDate: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingLockedReport(null)} className="px-4 py-2 rounded-xl border text-xs">
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingLockedReport}
                  className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium disabled:opacity-50"
                >
                  {savingLockedReport ? 'جاري الحفظ...' : 'حفظ ومزامنة التقرير'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
