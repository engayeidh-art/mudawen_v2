/**
 * The plans «انطلاقة» and «محترف», and everything a payment or the free month changes in an account.
 * Used by the app and by the server (worker/api.js), so both always give the same answer.
 *
 * - Each plan, extra report and review visit is a document in `plans`, edited from the admin console.
 * - Nothing here applies until an active «محترف» plan exists: until then every feature stays open.
 * - workspace.reportCredits is the one total. monthlyCredits is the part of it that ends with the period
 *   (monthlyCreditsExpireAt); the rest never ends. proUntil says until when the account is «محترف».
 */

export type PlanTier = 'basic' | 'pro';

export const TIER_LABEL: Record<PlanTier, string> = { basic: 'انطلاقة', pro: 'محترف' };

export const DAY_MS = 86400000;
export const PERIOD_MS = 30 * DAY_MS;
/** Every new engineer starts with this much of «محترف». */
export const TRIAL = { days: 30, reports: 10 };
export const TRIAL_NAME = 'شهر «محترف» المجاني';
export const MAX_QUANTITY = 20;

interface PlanDoc {
  id?: string;
  active?: boolean;
  tier?: PlanTier;
  unit?: 'report' | 'revisit';
  billingPeriod?: string;
  priceSar?: number;
  freeRevisits?: number;
  startsAt?: unknown;
}

interface AccountDoc {
  planId?: string;
  reportCredits?: number;
  monthlyCredits?: number;
  monthlyCreditsExpireAt?: unknown;
  proUntil?: unknown;
  subscriptionExpiresAt?: string;
  revisitCredits?: number;
}

interface ReportDoc {
  firstIssuedAt?: string;
  issuedVisits?: Record<string, { at?: string; free?: boolean }>;
  followUpVisits?: { id: string; visitNumber?: number; records?: Record<string, { reviewed?: boolean }> }[];
}

export function toMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const t = Date.parse(value.length === 10 ? `${value}T23:59:59` : value);
    return Number.isFinite(t) ? t : 0;
  }
  const v = value as { toMillis?: () => number; seconds?: number };
  if (typeof v.toMillis === 'function') return v.toMillis();
  return typeof v.seconds === 'number' ? v.seconds * 1000 : 0;
}

const count = (v: unknown) => Math.max(0, Math.trunc(Number(v) || 0));

export interface Catalog {
  /** The two plans are on sale: «محترف» features are closed to everyone else. */
  live: boolean;
  /** Review visits of each report that «محترف» gets for free. */
  freeRevisits: number;
  /** Price of one review visit; 0 = visits are free for everyone. */
  revisitPriceSar: number;
  /** Reports first issued before this keep free visits, as they were sold. */
  revisitFromMs: number;
  /** Older monthly plans, sold before there were two levels. */
  oldMonthlyIds: string[];
}

export function readCatalog(plans: PlanDoc[]): Catalog {
  const active = plans.filter((p) => p.active);
  const pro = active.find((p) => p.tier === 'pro');
  const visit = pro ? active.find((p) => p.unit === 'revisit') : undefined;
  return {
    live: Boolean(pro),
    freeRevisits: count(pro?.freeRevisits),
    revisitPriceSar: Number(visit?.priceSar) || 0,
    revisitFromMs: toMillis(visit?.startsAt),
    oldMonthlyIds: plans.filter((p) => p.billingPeriod === 'monthly' && !p.tier).map((p) => p.id || ''),
  };
}

export interface AccountPlan {
  tier: PlanTier | null;
  /** End of the current (or last) period, 0 = never subscribed. */
  expiresAtMs: number;
  proUntilMs: number;
  daysLeft: number;
  /** Plan reports still usable in this period. */
  monthlyCredits: number;
  /** Plan reports that ended unused; still inside reportCredits until the next purchase. */
  expiredMonthlyCredits: number;
  /** Reports that never end. */
  packCredits: number;
  usableCredits: number;
  revisitCredits: number;
}

export function accountPlan(ws: AccountDoc | null | undefined, catalog: Catalog, now: number): AccountPlan {
  const total = count(ws?.reportCredits);
  const stored = Math.min(total, count(ws?.monthlyCredits));
  let expiresAtMs = toMillis(ws?.monthlyCreditsExpireAt);
  let proUntilMs = toMillis(ws?.proUntil);
  if (!expiresAtMs && ws?.planId && catalog.oldMonthlyIds.includes(ws.planId)) {
    // Bought before there were two levels: everything stays open until the month they paid for ends
    expiresAtMs = proUntilMs = toMillis(ws.subscriptionExpiresAt);
  }
  const active = expiresAtMs > now;
  return {
    tier: !active ? null : proUntilMs > now ? 'pro' : 'basic',
    expiresAtMs,
    proUntilMs,
    daysLeft: active ? Math.max(1, Math.ceil((expiresAtMs - now) / DAY_MS)) : 0,
    monthlyCredits: active ? stored : 0,
    expiredMonthlyCredits: active ? 0 : stored,
    packCredits: total - stored,
    usableCredits: total - (active ? 0 : stored),
    revisitCredits: count(ws?.revisitCredits),
  };
}

/**
 * One more period of a plan. Paid days are never lost: renewing early adds to the end, moving up to «محترف»
 * starts its 30 days now, and buying «انطلاقة» during «محترف» adds its days after it.
 */
export function addPeriod(ws: AccountDoc, catalog: Catalog, tier: PlanTier, reports: number, now: number, ms = PERIOD_MS) {
  const cur = accountPlan(ws, catalog, now);
  const end = cur.tier ? cur.expiresAtMs : now;
  const renews = tier === 'basic' || cur.tier !== 'basic';
  const expires = renews ? end + ms : Math.max(end, now + ms);
  const proUntil = tier === 'pro' ? (cur.tier === 'pro' ? cur.proUntilMs : now) + ms : cur.proUntilMs;
  return {
    reportCredits: cur.usableCredits + count(reports),
    monthlyCredits: cur.monthlyCredits + count(reports),
    monthlyCreditsExpireAt: expires,
    proUntil,
    subscriptionExpiresAt: new Date(expires).toISOString().slice(0, 10),
  };
}

/** What issuing one review visit costs: already issued, free, one paid visit, or nothing left to pay with. */
export function revisitCost(
  ws: AccountDoc,
  report: ReportDoc,
  visitId: string,
  catalog: Catalog,
  now: number
): 'issued' | 'free' | 'paid' | 'none' {
  const issued = report.issuedVisits || {};
  if (issued[visitId]) return 'issued';
  if (!catalog.revisitPriceSar || toMillis(report.firstIssuedAt) < catalog.revisitFromMs) return 'issued';
  const plan = accountPlan(ws, catalog, now);
  const freeUsed = Object.values(issued).filter((v) => v.free).length;
  if (plan.tier === 'pro' && freeUsed < catalog.freeRevisits) return 'free';
  return plan.revisitCredits > 0 ? 'paid' : 'none';
}

/** A visit with recorded results that was not issued yet: re-issuing the report would hand its results over. */
export function unissuedVisit(ws: AccountDoc, report: ReportDoc, catalog: Catalog, now: number) {
  return (report.followUpVisits || []).find(
    (v) => Object.values(v.records || {}).some((r) => r.reviewed) && revisitCost(ws, report, v.id, catalog, now) !== 'issued'
  );
}
