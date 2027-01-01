import { DefectItem, DefectPhoto } from '../types/mudawwin';

// Browser-free on purpose: the Cloudflare worker uses these too (worker/aiTools.ts).

export const MAX_DEFECT_PHOTOS = 100;

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Normalizes a defect's photos list (supports both multi-photo `photos[]` and legacy single `photoId`/`photoUrl`).
 */
export function getDefectPhotos(defect: DefectItem): DefectPhoto[] {
  const result: DefectPhoto[] = [];
  const seen = new Set<string>();
  if (Array.isArray(defect.photos)) {
    for (const p of defect.photos) {
      if (p && (p.id || p.url)) {
        const key = p.id || p.url;
        if (!seen.has(key)) {
          seen.add(key);
          result.push(p);
        }
      }
    }
  }
  if ((defect.photoId || defect.photoUrl) && !seen.has(defect.photoId || defect.photoUrl || '')) {
    result.unshift({
      id: defect.photoId || `legacy_${defect.id}`,
      url: defect.photoUrl || (defect.photoId ? `local://${defect.photoId}` : ''),
      storagePath: defect.photoStoragePath || '',
      syncState: defect.photoSyncState || 'synced',
    });
  }
  return result;
}
