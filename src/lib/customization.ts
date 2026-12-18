import { useSyncExternalStore } from 'react';
import { InspectionReport, UserCustomization } from '../types/mudawwin';

/**
 * Account customization (الإعدادات ← تخصيص) shared with every screen without prop drilling.
 * App.tsx pushes the signed-in profile's values here whenever they change.
 */
let current: UserCustomization = {};
const listeners = new Set<() => void>();

const CUSTOM_KEYS: (keyof UserCustomization)[] = [
  'newProjectsWithoutRooms',
  'showAllLibraryItems',
  'nightTheme',
  'voiceNotes',
  'bigButtons',
  'fullCoverage',
];

/** Every switch as a plain boolean (missing → false). */
export function normalizeCustomization(next: UserCustomization | undefined): UserCustomization {
  const clean: UserCustomization = {};
  for (const key of CUSTOM_KEYS) clean[key] = Boolean(next?.[key]);
  return clean;
}

export function setAccountCustomization(next: UserCustomization | undefined): void {
  const clean = normalizeCustomization(next);
  if (CUSTOM_KEYS.every((key) => clean[key] === current[key])) return;
  current = clean;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAccountCustomization(): UserCustomization {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

/**
 * Show every library item/component/note (grouped by space type) instead of only the
 * current room's space type: always for projects without rooms, or for all projects when
 * the account switch is on.
 */
export function useShowAllLibrary(report?: Pick<InspectionReport, 'noRooms'> | null): boolean {
  const custom = useAccountCustomization();
  return Boolean(report?.noRooms || custom.showAllLibraryItems);
}
