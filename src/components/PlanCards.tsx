import React from 'react';
import { Check } from 'lucide-react';
import { SubscriptionPlan } from '../types/mudawwin';

const freeVisits = (n: number) =>
  n === 1 ? 'أول زيارة مراجعة لكل تقرير مجانًا' : n === 2 ? 'أول زيارتي مراجعة لكل تقرير مجانًا' : `أول ${n} زيارات مراجعة لكل تقرير مجانًا`;

interface PlanCardsProps {
  plans: SubscriptionPlan[];
  onChoose: (plan: SubscriptionPlan) => void;
  /** Words on the button of a plan. */
  action: (plan: SubscriptionPlan) => string;
  disabled?: boolean;
}

/** The plans, then what is sold one by one. Shown the same on the public prices page and inside the account. */
export const PlanCards: React.FC<PlanCardsProps> = ({ plans, onChoose, action, disabled }) => {
  const main = plans.filter((p) => !p.unit);
  const extras = plans.filter((p) => p.unit);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {main.map((plan) => (
          <div
            key={plan.id}
            className={`bg-white border rounded-2xl p-6 flex flex-col justify-between gap-6 ${
              plan.tier === 'pro' ? 'border-[#0F5C4D]' : 'border-[#E2E8F0]'
            }`}
          >
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-display font-bold text-[#0F172A]">{plan.name}</h2>
                {plan.audience && <p className="text-xs text-[#64748B] mt-1">{plan.audience}</p>}
              </div>
              <div className="pb-4 border-b border-[#E2E8F0]">
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
                  <span className="text-3xl font-mono font-bold tabular-nums text-[#0F172A]">{plan.priceSar}</span>
                  <span className="text-xs text-[#64748B]">
                    {plan.billingPeriod === 'monthly' ? 'ريال لكل 30 يومًا' : 'ريال، دفعة واحدة'}
                  </span>
                  {plan.priceNote && (
                    <span className="mr-auto px-2.5 py-1 rounded-lg bg-[#ECFDF5] text-[#0F5C4D] text-[11px] font-semibold">
                      {plan.priceNote}
                    </span>
                  )}
                </div>
                {!plan.tier && (
                  <div className="text-xs font-medium text-[#0F5C4D] mt-2">
                    <span className="font-mono">{plan.creditsIncluded}</span> تقرير فحص
                  </div>
                )}
              </div>
              <ul className="space-y-2 text-xs text-[#334155]">
                {[...(plan.features || []), ...(plan.freeRevisits ? [freeVisits(plan.freeRevisits)] : [])].map((feat) => (
                  <li key={feat} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-[#0F5C4D] shrink-0" />
                    <span className="leading-relaxed">{feat}</span>
                  </li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChoose(plan)}
              className="w-full py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] transition-colors disabled:opacity-50"
            >
              {action(plan)}
            </button>
          </div>
        ))}
      </div>

      {extras.length > 0 && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl divide-y divide-[#E2E8F0]">
          {extras.map((plan) => (
            <div key={plan.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#0F172A]">{plan.name}</h3>
                {plan.audience && <p className="text-xs text-[#64748B] mt-0.5">{plan.audience}</p>}
              </div>
              <div className="flex items-center gap-4">
                <span className="text-sm text-[#0F172A]">
                  <strong className="font-mono tabular-nums text-lg">{plan.priceSar}</strong> ريال
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChoose(plan)}
                  className="px-4 py-2 rounded-xl border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8F9FA] disabled:opacity-50"
                >
                  {action(plan)}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
