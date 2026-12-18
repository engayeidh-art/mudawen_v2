import React, { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { Building, Check, Copy, CreditCard, Landmark, ReceiptText, Tag, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  CreditLedgerEntry,
  PaymentRequest,
  PlatformBillingSettings,
  PromoOffer,
  SubscriptionPlan,
  UserProfile,
  Workspace,
} from '../types/mudawwin';
import { DEFAULT_BILLING_SETTINGS, DEFAULT_PLANS_SEED } from '../data/sbcCatalog';
import { submitBankTransferRequest } from '../lib/mudawwinService';
import { SUBSCRIBER_PERKS, formatExpiryDate, getSubscriptionStatus } from '../lib/subscription';

interface BillingViewProps {
  workspace: Workspace;
  profile: UserProfile;
  plans: SubscriptionPlan[];
  offers: PromoOffer[];
  billingSettings: PlatformBillingSettings | null;
  onToast: (msg: string) => void;
}

export const BillingView: React.FC<BillingViewProps> = ({
  workspace,
  profile,
  plans,
  offers,
  billingSettings,
  onToast,
}) => {
  const [ledger, setLedger] = useState<CreditLedgerEntry[]>([]);
  const [myPayments, setMyPayments] = useState<PaymentRequest[]>([]);
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlan | null>(null);

  // Checkout state
  const [offerInput, setOfferInput] = useState('');
  const [appliedOffer, setAppliedOffer] = useState<PromoOffer | null>(null);
  const [offerMsg, setOfferMsg] = useState('');
  const [transferReference, setTransferReference] = useState('');
  const [senderBank, setSenderBank] = useState('مصرف الراجحي');
  const [senderName, setSenderName] = useState(profile.fullName);
  const [receiptNote, setReceiptNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedIban, setCopiedIban] = useState(false);

  const activePlans =
    plans.filter((p) => p.active).length > 0
      ? plans.filter((p) => p.active).sort((a, b) => a.sortOrder - b.sortOrder)
      : (DEFAULT_PLANS_SEED as SubscriptionPlan[]);

  const bank = billingSettings || (DEFAULT_BILLING_SETTINGS as PlatformBillingSettings);
  const sub = getSubscriptionStatus(workspace, plans);

  useEffect(() => {
    const path = `workspaces/${workspace.id}/creditLedger`;
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(30));
    const unsub = onSnapshot(
      q,
      (snap) => setLedger(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CreditLedgerEntry, 'id'>) }))),
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [workspace.id]);

  useEffect(() => {
    const q = query(collection(db, 'paymentRequests'), where('userId', '==', profile.uid), limit(25));
    const unsub = onSnapshot(
      q,
      (snap) => setMyPayments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRequest, 'id'>) }))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'paymentRequests')
    );
    return unsub;
  }, [profile.uid]);

  const handleApplyOffer = () => {
    const clean = offerInput.trim().toUpperCase();
    if (!clean) return;
    const found = offers.find((o) => o.active && o.code.toUpperCase() === clean);
    if (!found) {
      setAppliedOffer(null);
      setOfferMsg('كود العرض غير صالح أو منتهي الصلاحية.');
      return;
    }
    if (found.usedCount >= found.maxUses) {
      setAppliedOffer(null);
      setOfferMsg('بلغ هذا العرض الحد الأقصى للاستخدام.');
      return;
    }
    if (found.expiresAt && found.expiresAt < new Date().toISOString().slice(0, 10)) {
      setAppliedOffer(null);
      setOfferMsg('انتهت صلاحية هذا العرض.');
      return;
    }
    if (selectedPlan && (!Array.isArray(found.planIds) || !found.planIds.includes(selectedPlan.id))) {
      setAppliedOffer(null);
      setOfferMsg('هذا الكود للاشتراك الشهري فقط');
      return;
    }
    setAppliedOffer(found);
    setOfferMsg(`تم تطبيق العرض: ${found.title}`);
  };

  const calcTotals = (plan: SubscriptionPlan) => {
    let discountSar = 0;
    let bonusCredits = 0;
    if (appliedOffer) {
      if (appliedOffer.discountType === 'percent') {
        discountSar = Math.round((plan.priceSar * appliedOffer.value) / 100);
      } else if (appliedOffer.discountType === 'fixed') {
        discountSar = Math.min(plan.priceSar, appliedOffer.value);
      } else if (appliedOffer.discountType === 'bonus_credits') {
        bonusCredits = Math.round(appliedOffer.value);
      }
    }
    return {
      discountSar,
      bonusCredits,
      finalPriceSar: Math.max(0, plan.priceSar - discountSar),
      totalCredits: plan.creditsIncluded + bonusCredits,
    };
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan || !transferReference.trim()) return;
    if (appliedOffer && (!Array.isArray(appliedOffer.planIds) || !appliedOffer.planIds.includes(selectedPlan.id))) {
      setAppliedOffer(null);
      setOfferMsg('هذا الكود للاشتراك الشهري فقط');
      return;
    }
    setSubmitting(true);
    try {
      await submitBankTransferRequest({
        workspace,
        profile,
        plan: selectedPlan,
        appliedOffer,
        transferReference,
        senderBank,
        senderName,
        receiptNote,
      });
      setSelectedPlan(null);
      setTransferReference('');
      setReceiptNote('');
      setAppliedOffer(null);
      setOfferInput('');
      setOfferMsg('');
      onToast('تم إرسال تأكيد الحوالة البنكية — سيتم تفعيل الرصيد فور اعتماد الإدارة');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر إرسال طلب الحوالة');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8 max-w-6xl">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#0F172A]">الاشتراكات والباقات ورصيد التقارير</h1>
        <p className="text-sm text-[#475569] mt-1">
          يُخصم رصيد التقرير مرة واحدة فقط عند أول إصدار، وإعادة الإصدار بعد التعديل أو المتابعة مجانية دائماً.
          تقارير الباقة الشهرية صالحة 30 يوم، وتقارير الحزم ما تنتهي.
        </p>
      </div>

      {/* Current Balance Banner */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
        <div>
          <div className="text-xs text-[#64748B]">الباقة الحالية</div>
          <div className="text-lg font-display font-bold text-[#0F172A] mt-1">{workspace.planName}</div>
          <div className={`text-xs mt-1 font-medium ${sub.isSubscriber ? 'text-[#0F5C4D]' : 'text-[#64748B]'}`}>
            {sub.isSubscriber
              ? `مشترك · ينتهي ${formatExpiryDate(sub.expiresAtMs)} (باقي ${sub.daysLeft} يوم)`
              : sub.expiresAtMs
                ? `انتهى الاشتراك الشهري ${formatExpiryDate(sub.expiresAtMs)}`
                : 'غير مشترك في الباقة الشهرية'}
          </div>
          <div className="text-xs text-[#64748B] mt-1">
            م. {profile.fullName} · عضوية <span className="font-mono text-[#0F172A]">{profile.sceNumber}</span>
          </div>
        </div>
        <div>
          <div className="text-xs text-[#64748B]">رصيد التقارير المتاح</div>
          <div className="text-3xl font-mono font-bold tabular-nums text-[#0F5C4D] mt-1">
            {sub.usableCredits}
          </div>
          <div className="text-xs text-[#475569] mt-1 space-y-0.5">
            {sub.isSubscriber && (
              <div>
                من الباقة الشهرية: <span className="font-mono font-semibold">{sub.monthlyCredits}</span> (تنتهي{' '}
                {formatExpiryDate(sub.expiresAtMs)})
              </div>
            )}
            <div>
              من الحزم: <span className="font-mono font-semibold">{sub.packCredits}</span> (ما تنتهي)
            </div>
            {sub.expiredMonthlyCredits > 0 && (
              <div className="text-[#B45309]">
                {sub.expiredMonthlyCredits} تقرير شهري انتهت صلاحيتها مع نهاية الشهر
              </div>
            )}
          </div>
        </div>
        <div>
          <div className="text-xs text-[#64748B]">وسائل الدفع المتاحة</div>
          <div className="text-sm font-semibold text-[#0F172A] mt-1 flex items-center gap-1.5">
            <Landmark className="w-4 h-4 text-[#0F5C4D]" />
            <span>حوالة بنكية (تأكيد فوري من الإدارة)</span>
          </div>
          <div className="text-xs text-[#64748B] mt-1 flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5" />
            <span>
              {bank.onlineGatewayEnabled ? 'بوابة الدفع الإلكتروني مفعّلة' : 'بوابة الدفع الإلكتروني ستُضاف قريباً'}
            </span>
          </div>
        </div>
      </div>

      {/* Plans Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {activePlans.map((plan) => (
          <div
            key={plan.id}
            className="bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col justify-between gap-6"
          >
            <div className="space-y-4">
              <div>
                <div className="text-xs text-[#0F5C4D] font-medium mb-1">
                  {plan.billingPeriod === 'monthly' ? 'اشتراك شهري' : 'حزمة رصيد إضافي'}
                </div>
                <h2 className="text-lg font-display font-bold text-[#0F172A]">{plan.name}</h2>
                {plan.audience && <p className="text-xs text-[#64748B] mt-1">{plan.audience}</p>}
              </div>

              <div className="pb-4 border-b border-[#E2E8F0]">
                <span className="text-3xl font-mono font-bold tabular-nums text-[#0F172A]">{plan.priceSar}</span>
                <span className="text-xs text-[#64748B] mr-1.5">
                  ريال سعودي {plan.billingPeriod === 'monthly' ? '/ شهرياً' : '/ دفعة واحدة'}
                </span>
                <div className="text-xs font-medium text-[#0F5C4D] mt-2 font-mono">
                  +{plan.creditsIncluded} تقرير فحص
                </div>
              </div>

              {plan.billingPeriod === 'monthly' && (
                <div className="text-[11px] text-[#475569] -mt-2">التقارير صالحة 30 يوم من التفعيل</div>
              )}

              <ul className="space-y-2 text-xs text-[#334155]">
                {(plan.billingPeriod === 'monthly'
                  ? [...(plan.features || []), ...SUBSCRIBER_PERKS.filter((p) => !(plan.features || []).includes(p))]
                  : plan.features || []
                ).map((feat, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-[#0F5C4D] mt-0.5 shrink-0" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={() => {
                setSelectedPlan(plan);
                setAppliedOffer(null);
                setOfferInput('');
                setOfferMsg('');
              }}
              className="w-full py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] transition-colors"
            >
              اختيار الباقة والدفع بحوالة بنكية
            </button>
          </div>
        ))}
      </div>

      {/* Transfer Requests & Credit Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A]">
            <Building className="w-4 h-4 text-[#0F5C4D]" />
            <span>طلبات الحوالات البنكية</span>
          </div>
          {myPayments.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B]">لا توجد طلبات حوالة مسجلة بعد.</div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {myPayments.map((p) => (
                <div key={p.id} className="p-4 flex items-start justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-[#0F172A]">{p.planName}</div>
                    <div className="text-[#64748B] mt-0.5 font-mono">
                      {p.finalPriceSar} ر.س · +{p.creditsToAdd} تقرير · مرجع {p.transferReference}
                    </div>
                    {p.adminNote && <div className="text-[#475569] mt-1">ملاحظة الإدارة: {p.adminNote}</div>}
                  </div>
                  <span
                    className={`font-semibold shrink-0 ${
                      p.status === 'approved'
                        ? 'text-[#16A34A]'
                        : p.status === 'rejected'
                        ? 'text-[#DC2626]'
                        : 'text-[#B45309]'
                    }`}
                  >
                    {p.status === 'approved' ? 'تم التأكيد' : p.status === 'rejected' ? 'مرفوض' : 'بانتظار التأكيد'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A]">
            <ReceiptText className="w-4 h-4 text-[#0F5C4D]" />
            <span>سجل حركات رصيد التقارير</span>
          </div>
          {ledger.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B]">ستظهر حركات خصم وشحن الرصيد هنا تلقائياً.</div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {ledger.map((item) => (
                <div key={item.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div className="text-[#334155]">{item.description}</div>
                  <span
                    dir="ltr"
                    className={`font-mono font-semibold tabular-nums shrink-0 ${
                      item.delta > 0 ? 'text-[#16A34A]' : item.delta < 0 ? 'text-[#DC2626]' : 'text-[#64748B]'
                    }`}
                  >
                    {item.delta > 0 ? `+${item.delta}` : item.delta}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bank Transfer Checkout Modal */}
      {selectedPlan && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-xl max-h-[92vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-display font-bold text-[#0F172A]">إتمام الاشتراك عبر الحوالة البنكية</h3>
                <p className="text-xs text-[#64748B] mt-0.5">{selectedPlan.name}</p>
              </div>
              <button type="button" onClick={() => setSelectedPlan(null)} className="p-1.5 rounded-lg hover:bg-[#F1F4F6]">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Platform Bank Details */}
            <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] space-y-2 text-xs">
              <div className="font-semibold text-[#0F172A]">بيانات الحساب البنكي للتحويل</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div><span className="text-[#64748B]">البنك:</span> <strong>{bank.bankName}</strong></div>
                <div><span className="text-[#64748B]">المستفيد:</span> <strong>{bank.accountHolder}</strong></div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="font-mono text-[#0F5C4D] font-semibold" dir="ltr">{bank.iban}</div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(bank.iban).catch(() => {});
                    setCopiedIban(true);
                    setTimeout(() => setCopiedIban(false), 1800);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#CBD5E1] bg-white text-[11px] text-[#0F172A]"
                >
                  {copiedIban ? <Check className="w-3 h-3 text-[#16A34A]" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedIban ? 'نُسخ الآيبان' : 'نسخ IBAN'}</span>
                </button>
              </div>
              {bank.transferInstructions && <p className="text-[11px] text-[#64748B] pt-1">{bank.transferInstructions}</p>}
            </div>

            {/* Promo Code Box */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Tag className="w-3.5 h-3.5 text-[#94A3B8] absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    dir="ltr"
                    value={offerInput}
                    onChange={(e) => setOfferInput(e.target.value)}
                    placeholder="كود عرض أو خصم (اختياري)"
                    className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left uppercase"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleApplyOffer}
                  className="px-4 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium hover:bg-[#F1F4F6]"
                >
                  تطبيق الكود
                </button>
              </div>
              {offerMsg && (
                <div className={`text-xs ${appliedOffer ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>{offerMsg}</div>
              )}
            </div>

            {/* Price Summary */}
            {(() => {
              const totals = calcTotals(selectedPlan);
              return (
                <div className="p-4 rounded-xl border border-[#E2E8F0] space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">سعر الباقة</span>
                    <span className="font-mono">{selectedPlan.priceSar} ر.س</span>
                  </div>
                  {totals.discountSar > 0 && (
                    <div className="flex justify-between text-[#16A34A]">
                      <span>الخصم ({appliedOffer?.code})</span>
                      <span className="font-mono">-{totals.discountSar} ر.س</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-sm text-[#0F172A] pt-2 border-t border-[#E2E8F0]">
                    <span>المبلغ المطلوب تحويله</span>
                    <span className="font-mono text-[#0F5C4D]">{totals.finalPriceSar} ر.س</span>
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    الرصيد الذي سيُضاف عند التأكيد: <strong className="font-mono text-[#0F172A]">{totals.totalCredits} تقرير</strong>
                  </div>
                </div>
              );
            })()}

            <form onSubmit={handleSubmitTransfer} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">رقم مرجع الحوالة *</label>
                  <input
                    required
                    type="text"
                    dir="ltr"
                    value={transferReference}
                    onChange={(e) => setTransferReference(e.target.value)}
                    placeholder="FT2612098812"
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">البنك المحوّل منه</label>
                  <input
                    type="text"
                    value={senderBank}
                    onChange={(e) => setSenderBank(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">اسم صاحب الحساب المحوّل</label>
                <input
                  type="text"
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">ملاحظات إضافية (اختياري)</label>
                <input
                  type="text"
                  value={receiptNote}
                  onChange={(e) => setReceiptNote(e.target.value)}
                  placeholder="تاريخ ووقت التحويل أو أي ملاحظة..."
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setSelectedPlan(null)} className="px-4 py-2 rounded-xl border border-[#E2E8F0] text-xs">
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
                >
                  {submitting ? 'جاري الإرسال...' : 'تأكيد إرسال الحوالة للمراجعة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
