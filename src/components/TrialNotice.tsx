import React from 'react';
import { Workspace } from '../types/mudawwin';
import { isIosApp } from '../lib/nativeApp';
import { getAccountPlan, useCatalog } from '../lib/subscription';

const DAYS_BEFORE = 7;

/** In the last days of the free month: what stops, what stays, and the way to the plans. */
export const TrialNotice: React.FC<{ workspace: Workspace; onOpenBilling?: () => void }> = ({ workspace, onOpenBilling }) => {
  useCatalog();
  const plan = getAccountPlan(workspace);
  if (plan.tier !== 'pro' || workspace.planId !== 'starter_trial' || plan.daysLeft > DAYS_BEFORE) return null;
  const left = plan.daysLeft === 1 ? 'ينتهي شهرك المجاني خلال يوم.' : plan.daysLeft === 2 ? 'ينتهي شهرك المجاني خلال يومين.' : `ينتهي شهرك المجاني خلال ${plan.daysLeft} أيام.`;
  return (
    <div className="bg-white dark:bg-[#131C24] border border-[#0F5C4D]/40 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
      <div className="text-xs leading-relaxed text-[#475569] dark:text-[#CBD5E1] max-w-2xl">
        <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9]">{left}</p>
        <p>
          بعدها يتوقف شعارك على التقارير الجديدة، والتسجيل الصوتي، وربط الذكاء الاصطناعي، ومشاريع العملاء
          {plan.monthlyCredits > 0 ? '، وينتهي ما بقي من التقارير المجانية' : ''}. تقاريرك الصادرة وكل بياناتك تبقى.
        </p>
      </div>
      {isIosApp ? null : onOpenBilling ? (
        <button
          type="button"
          onClick={onOpenBilling}
          className="px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
        >
          عرض الباقات
        </button>
      ) : (
        <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">الاشتراك من واجهة المكتب.</span>
      )}
    </div>
  );
};
