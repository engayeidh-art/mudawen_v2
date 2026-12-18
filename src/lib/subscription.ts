import { useSyncExternalStore } from 'react';
import { SubscriptionPlan, Workspace } from '../types/mudawwin';

/**
 * Monthly subscription vs report packs.
 *
 * - Monthly plan: its reports (workspace.monthlyCredits) are valid for 30 days
 *   (workspace.monthlyCreditsExpireAt). Unused ones expire with the month.
 * - Report packs (e.g. 10 reports): never expire. They are the rest of workspace.reportCredits.
 * - workspace.reportCredits stays the single total that the Firestore rules decrement on first issue,
 *   so monthlyCredits is always a part of it (monthlyCredits <= reportCredits).
 * - An active monthly subscription also unlocks the subscriber-only features (تخصيص, company logo,
 *   team inspectors, free follow-up visit).
 */
export const SUBSCRIPTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SubscriptionStatus {
  /** Active monthly subscription right now. */
  isSubscriber: boolean;
  /** When the current (or last) monthly period ends, ms since epoch (0 = never subscribed). */
  expiresAtMs: number;
  /** Whole days left in the period (0 when not active). */
  daysLeft: number;
  /** Monthly reports still usable this period. */
  monthlyCredits: number;
  /** Monthly reports that expired unused (still counted inside reportCredits until the next purchase). */
  expiredMonthlyCredits: number;
  /** Pack reports: never expire. */
  packCredits: number;
  /** What can be issued right now: packs + active monthly. */
  usableCredits: number;
}

function toMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const t = Date.parse(value.length === 10 ? `${value}T23:59:59` : value);
    return Number.isFinite(t) ? t : 0;
  }
  const v = value as { toMillis?: () => number; seconds?: number };
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  return 0;
}

export function getSubscriptionStatus(
  workspace: Pick<Workspace, 'reportCredits' | 'monthlyCredits' | 'monthlyCreditsExpireAt' | 'subscriptionExpiresAt' | 'planId'> | null | undefined,
  plans: Pick<SubscriptionPlan, 'id' | 'billingPeriod'>[] = [],
  now: number = Date.now()
): SubscriptionStatus {
  if (!workspace) {
    return {
      isSubscriber: false,
      expiresAtMs: 0,
      daysLeft: 0,
      monthlyCredits: 0,
      expiredMonthlyCredits: 0,
      packCredits: 0,
      usableCredits: 0,
    };
  }
  const total = Math.max(0, Number(workspace.reportCredits) || 0);
  const storedMonthly = Math.min(total, Math.max(0, Number(workspace.monthlyCredits) || 0));

  let expiresAtMs = toMillis(workspace.monthlyCreditsExpireAt);
  if (!expiresAtMs) {
    // Subscriptions approved before monthly credits were split out: a monthly plan with a future
    // end date still counts as a subscription (its credits stay as never-expiring pack credits).
    const plan = plans.find((p) => p.id === workspace.planId);
    if (plan?.billingPeriod === 'monthly' || workspace.planId === 'solo_monthly') {
      expiresAtMs = toMillis(workspace.subscriptionExpiresAt);
    }
  }

  const isSubscriber = expiresAtMs > now;
  const monthlyCredits = isSubscriber ? storedMonthly : 0;
  const expiredMonthlyCredits = isSubscriber ? 0 : storedMonthly;
  const packCredits = Math.max(0, total - storedMonthly);
  return {
    isSubscriber,
    expiresAtMs,
    daysLeft: isSubscriber ? Math.max(1, Math.ceil((expiresAtMs - now) / DAY_MS)) : 0,
    monthlyCredits,
    expiredMonthlyCredits,
    packCredits,
    usableCredits: packCredits + monthlyCredits,
  };
}

/** Which kind of credit the first issue uses: monthly first (they expire), then packs. */
export function pickCreditToSpend(status: SubscriptionStatus): 'monthly' | 'pack' | null {
  if (status.monthlyCredits >= 1) return 'monthly';
  if (status.packCredits >= 1) return 'pack';
  return null;
}

export function formatExpiryDate(ms: number): string {
  if (!ms) return '';
  return new Date(ms).toISOString().slice(0, 10);
}

/* ---------- shared store: is the active workspace subscribed? ---------- */

let subscriber = false;
const listeners = new Set<() => void>();

export function setSubscriberActive(next: boolean): void {
  if (next === subscriber) return;
  subscriber = next;
  listeners.forEach((l) => l());
}

export function isSubscriberActive(): boolean {
  return subscriber;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useIsSubscriber(): boolean {
  return useSyncExternalStore(subscribe, () => subscriber, () => subscriber);
}

/** Short Arabic line used wherever a locked feature is tapped. */
export const SUBSCRIBERS_ONLY_MSG = 'هذي الميزة للمشتركين في الباقة الشهرية — اشترك من «الاشتراكات»';

/** What a monthly subscription adds on top of today's app (shown on the monthly plan card). */
export const SUBSCRIBER_PERKS: string[] = [
  'التخصيص كامل: مشاريع بدون غرف، الثيم الليلي، الوضع الصوتي، الأزرار الكبيرة، التغطية الكاملة',
  '«تم رصدها» و«سابقة» بضغطة، ومشاريع العملاء مع ملاحظاتها السابقة من Excel',
  'شعار شركتك على غلاف التقرير',
  'أكثر من فاحص تحت حساب واحد',
  'زيارة المتابعة مجاناً',
];
