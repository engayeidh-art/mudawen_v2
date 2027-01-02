import { useSyncExternalStore } from 'react';
import { SubscriptionPlan, Workspace } from '../types/mudawwin';
import { AccountPlan, Catalog, TIER_LABEL, TRIAL_NAME, accountPlan, readCatalog } from './planRules';

/** The open account's plan, shared with every screen. App.tsx keeps it up to date. */
let catalog: Catalog = readCatalog([]);
let proOpen = true;
const listeners = new Set<() => void>();

export function setBillingState(plans: SubscriptionPlan[], workspace: Workspace | null | undefined): void {
  const next = readCatalog(plans);
  const open = !next.live || accountPlan(workspace, next, Date.now()).tier === 'pro';
  if (open === proOpen && JSON.stringify(next) === JSON.stringify(catalog)) return;
  catalog = next;
  proOpen = open;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** «محترف» features are open: the account is on «محترف», or the two plans are not on sale yet. */
export function useProOpen(): boolean {
  return useSyncExternalStore(subscribe, () => proOpen, () => proOpen);
}

export function useCatalog(): Catalog {
  return useSyncExternalStore(subscribe, () => catalog, () => catalog);
}

export function getCatalog(): Catalog {
  return catalog;
}

export function getAccountPlan(workspace: Workspace | null | undefined): AccountPlan {
  return accountPlan(workspace, catalog, Date.now());
}

/** What the account is on, in words. */
export function planLabel(workspace: Workspace, plan: AccountPlan): string {
  if (!catalog.live) return workspace.planName;
  if (plan.tier === 'pro' && workspace.planId === 'starter_trial') return TRIAL_NAME;
  return plan.tier ? `باقة «${TIER_LABEL[plan.tier]}»` : 'بدون اشتراك';
}

export function formatExpiryDate(ms: number): string {
  return ms ? new Date(ms).toISOString().slice(0, 10) : '';
}

export const PRO_ONLY_MSG = 'هذه الميزة في باقة «محترف». اشترك من «الاشتراك والرصيد».';
