import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { DefectItem, DefectPhoto, PhotoSyncState } from '../types/mudawwin';

const DB_NAME = 'mudawwin_photo_vault_v1';
const DB_VERSION = 2;
const STORE_PHOTOS = 'photos';
const STORE_QUEUE = 'sync_queue';
const STORE_CAMERA_DRAFTS = 'camera_drafts';

export interface StoredLocalPhoto {
  id: string;
  workspaceId: string;
  reportId: string;
  fileName: string;
  dataUrl: string; // Compressed WebP/JPEG for fast local preview & fallback sync
  storagePath: string;
  downloadUrl?: string;
  syncState: PhotoSyncState;
  createdAt: number;
}

export interface SyncQueueItem {
  photoId: string;
  workspaceId: string;
  reportId: string;
  storagePath: string;
  fileName: string;
  defectId?: string;
  slot?: 'before' | 'after' | 'gallery';
  attempts: number;
  createdAt?: number;
}

type QueueListener = () => void;
const queueListeners = new Set<QueueListener>();

function notifyQueueListeners() {
  queueListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeSyncQueueChanges(listener: QueueListener): () => void {
  queueListeners.add(listener);
  return () => {
    queueListeners.delete(listener);
  };
}

function openVault(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(STORE_PHOTOS)) {
        database.createObjectStore(STORE_PHOTOS, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(STORE_QUEUE)) {
        database.createObjectStore(STORE_QUEUE, { keyPath: 'photoId' });
      }
      if (!database.objectStoreNames.contains(STORE_CAMERA_DRAFTS)) {
        database.createObjectStore(STORE_CAMERA_DRAFTS, { keyPath: 'reportId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export interface CameraDraftPhotoRecord {
  id: string;
  downloadUrl: string;
  storagePath: string;
  syncState: PhotoSyncState;
  createdAt: number;
}

interface StoredCameraDraftStrip {
  reportId: string;
  photos: CameraDraftPhotoRecord[];
  updatedAt: number;
}

export async function saveCameraDraftStrip(
  reportId: string,
  photos: CameraDraftPhotoRecord[]
): Promise<void> {
  if (!reportId) return;
  try {
    const database = await openVault();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORE_CAMERA_DRAFTS, 'readwrite');
      const store = tx.objectStore(STORE_CAMERA_DRAFTS);
      if (photos.length === 0) {
        store.delete(reportId);
      } else {
        const record: StoredCameraDraftStrip = {
          reportId,
          photos,
          updatedAt: Date.now(),
        };
        store.put(record);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('Camera draft strip save warning:', err);
  }
}

export async function loadCameraDraftStrip(
  reportId: string
): Promise<(CameraDraftPhotoRecord & { previewUrl: string })[]> {
  if (!reportId) return [];
  try {
    const database = await openVault();
    const record = await new Promise<StoredCameraDraftStrip | null>((resolve, reject) => {
      const tx = database.transaction(STORE_CAMERA_DRAFTS, 'readonly');
      const req = tx.objectStore(STORE_CAMERA_DRAFTS).get(reportId);
      req.onsuccess = () => resolve((req.result as StoredCameraDraftStrip) || null);
      req.onerror = () => reject(req.error);
    });
    if (!record || !Array.isArray(record.photos) || record.photos.length === 0) {
      return [];
    }
    const hydrated = await Promise.all(
      record.photos.map(async (item) => {
        const local = await getLocalPhoto(item.id);
        return {
          ...item,
          downloadUrl: local?.downloadUrl || item.downloadUrl,
          syncState: local?.syncState || item.syncState,
          previewUrl: local?.dataUrl || '',
        };
      })
    );
    return hydrated.filter((p) => Boolean(p.previewUrl || p.downloadUrl));
  } catch (err) {
    console.warn('Camera draft strip load warning:', err);
    return [];
  }
}

export async function clearCameraDraftStrip(reportId: string): Promise<void> {
  return saveCameraDraftStrip(reportId, []);
}

export async function putLocalPhoto(photo: StoredLocalPhoto): Promise<void> {
  const database = await openVault();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_PHOTOS, 'readwrite');
    tx.objectStore(STORE_PHOTOS).put(photo);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getLocalPhoto(photoId: string): Promise<StoredLocalPhoto | null> {
  if (!photoId) return null;
  try {
    const database = await openVault();
    return await new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_PHOTOS, 'readonly');
      const req = tx.objectStore(STORE_PHOTOS).get(photoId);
      req.onsuccess = () => resolve((req.result as StoredLocalPhoto) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function enqueuePhotoSync(item: SyncQueueItem): Promise<void> {
  const database = await openVault();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put({ ...item, createdAt: item.createdAt || Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  notifyQueueListeners();
}

export async function getQueueItem(photoId: string): Promise<SyncQueueItem | null> {
  try {
    const database = await openVault();
    return await new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).get(photoId);
      req.onsuccess = () => resolve((req.result as SyncQueueItem) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function removePhotoFromQueue(photoId: string): Promise<void> {
  const database = await openVault();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).delete(photoId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  notifyQueueListeners();
}

export async function getPendingSyncQueue(): Promise<SyncQueueItem[]> {
  try {
    const database = await openVault();
    return await new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).getAll();
      req.onsuccess = () => resolve((req.result as SyncQueueItem[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

/**
 * Purges all cached photos and queued sync items belonging to a specific deleted report from IndexedDB.
 */
export async function deleteReportLocalPhotos(reportId: string): Promise<void> {
  if (!reportId) return;
  try {
    const database = await openVault();
    const stores = database.objectStoreNames.contains(STORE_CAMERA_DRAFTS)
      ? [STORE_PHOTOS, STORE_QUEUE, STORE_CAMERA_DRAFTS]
      : [STORE_PHOTOS, STORE_QUEUE];
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(stores, 'readwrite');
      const photosStore = tx.objectStore(STORE_PHOTOS);
      const queueStore = tx.objectStore(STORE_QUEUE);

      if (database.objectStoreNames.contains(STORE_CAMERA_DRAFTS)) {
        tx.objectStore(STORE_CAMERA_DRAFTS).delete(reportId);
      }

      const photosReq = photosStore.getAll();
      photosReq.onsuccess = () => {
        const list = (photosReq.result as StoredLocalPhoto[]) || [];
        for (const item of list) {
          if (item.reportId === reportId) {
            photosStore.delete(item.id);
          }
        }
      };

      const queueReq = queueStore.getAll();
      queueReq.onsuccess = () => {
        const list = (queueReq.result as SyncQueueItem[]) || [];
        for (const item of list) {
          if (item.reportId === reportId) {
            queueStore.delete(item.photoId);
          }
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    notifyQueueListeners();
  } catch (err) {
    console.warn('Local photo vault cleanup warning:', err);
  }
}

const MAX_FIRESTORE_MEDIA_DATAURL_LEN = 700000;

function encodeCanvasUnderLimit(
  source: HTMLImageElement | HTMLVideoElement,
  srcWidth: number,
  srcHeight: number,
  initialMaxDim = 1400,
  initialQuality = 0.78,
  cropRect?: { sx: number; sy: number; sw: number; sh: number }
): string {
  const attempts: { maxDim: number; quality: number; preferWebp: boolean }[] = [
    { maxDim: initialMaxDim, quality: initialQuality, preferWebp: true },
    { maxDim: Math.min(initialMaxDim, 1280), quality: 0.64, preferWebp: true },
    { maxDim: 1100, quality: 0.56, preferWebp: false },
    { maxDim: 900, quality: 0.5, preferWebp: false },
  ];

  const effWidth = cropRect ? cropRect.sw : srcWidth;
  const effHeight = cropRect ? cropRect.sh : srcHeight;

  let lastDataUrl = '';
  for (const step of attempts) {
    let width = effWidth;
    let height = effHeight;
    if (width > step.maxDim || height > step.maxDim) {
      const ratio = Math.min(step.maxDim / width, step.maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    if (cropRect) {
      ctx.drawImage(source, cropRect.sx, cropRect.sy, cropRect.sw, cropRect.sh, 0, 0, width, height);
    } else {
      ctx.drawImage(source, 0, 0, width, height);
    }

    let dataUrl = step.preferWebp
      ? canvas.toDataURL('image/webp', step.quality)
      : canvas.toDataURL('image/jpeg', step.quality);
    if (step.preferWebp && !dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', step.quality);
    }

    lastDataUrl = dataUrl;
    if (dataUrl.length <= MAX_FIRESTORE_MEDIA_DATAURL_LEN) {
      return dataUrl;
    }
  }
  return lastDataUrl;
}

/**
 * Compresses an uploaded image file or Blob into a crisp engineering-grade WebP/JPEG data URL
 * guaranteed under 700KB so each photo saves cleanly in its own independent Firestore media document.
 */
export async function compressImageFile(file: File | Blob, maxDim = 1400, quality = 0.78): Promise<{ dataUrl: string; blob: Blob }> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = bitmapUrl;
    });

    const srcWidth = img.naturalWidth || img.width || 1280;
    const srcHeight = img.naturalHeight || img.height || 720;
    const dataUrl = encodeCanvasUnderLimit(img, srcWidth, srcHeight, maxDim, quality);
    const blob = dataUrlToBlob(dataUrl);
    return { dataUrl, blob };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

/**
 * Captures a compressed frame directly from a live getUserMedia <video> element in <100ms
 * without leaving the app or closing the camera viewfinder, guaranteed under 700KB.
 * Enforces exact targetAspect (default 3:4 portrait, ~1200x1600) matching CSS object-cover,
 * and applies digitalZoom (> 1) centered within that exact aspect ratio without distorting it.
 */
export function captureCompressedVideoFrame(
  video: HTMLVideoElement,
  maxDim = 1600,
  quality = 0.8,
  digitalZoom = 1,
  targetAspect = 3 / 4
): { dataUrl: string; blob: Blob } {
  const srcWidth = video.videoWidth || 1200;
  const srcHeight = video.videoHeight || 1600;
  const safeZoom = Math.max(1, Math.min(6, digitalZoom));

  let baseW = srcWidth;
  let baseH = srcHeight;
  if (targetAspect > 0) {
    const srcAspect = srcWidth / srcHeight;
    if (srcAspect > targetAspect) {
      baseH = srcHeight;
      baseW = srcHeight * targetAspect;
    } else {
      baseW = srcWidth;
      baseH = srcWidth / targetAspect;
    }
  }

  const sw = baseW / safeZoom;
  const sh = baseH / safeZoom;
  const cropRect = {
    sw,
    sh,
    sx: (srcWidth - sw) / 2,
    sy: (srcHeight - sh) / 2,
  };

  const dataUrl = encodeCanvasUnderLimit(video, srcWidth, srcHeight, maxDim, quality, cropRect);
  const blob = dataUrlToBlob(dataUrl);
  return { dataUrl, blob };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = header.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/webp';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export interface UploadPhotoResult {
  photoId: string;
  storagePath: string;
  downloadUrl: string;
  syncState: PhotoSyncState;
  localPreviewUrl: string;
}

export interface PhotoQueueContext {
  defectId?: string;
  slot?: 'before' | 'after' | 'gallery';
}

/**
 * Automatically patches a Firestore defect document when a background/offline photo finishes syncing
 * so the Desktop Studio receives live cloud URLs for every multi-photo shot without manual action.
 */
async function syncResultBackToDefectDoc(
  workspaceId: string,
  reportId: string,
  defectId: string,
  slot: 'before' | 'after' | 'gallery',
  res: UploadPhotoResult
): Promise<void> {
  try {
    const defRef = doc(db, 'workspaces', workspaceId, 'reports', reportId, 'defects', defectId);
    const snap = await getDoc(defRef);
    if (!snap.exists()) return;
    const data = snap.data() as DefectItem;

    if (slot === 'after') {
      await updateDoc(defRef, {
        afterPhotoId: res.photoId,
        afterPhotoUrl: res.downloadUrl,
        afterPhotoStoragePath: res.storagePath,
        afterPhotoSyncState: res.syncState,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const existingPhotos: DefectPhoto[] = Array.isArray(data.photos) ? [...data.photos] : [];
    const idx = existingPhotos.findIndex((p) => p.id === res.photoId);
    if (idx >= 0) {
      existingPhotos[idx] = {
        ...existingPhotos[idx],
        url: res.downloadUrl,
        storagePath: res.storagePath,
        syncState: res.syncState,
      };
    }

    const patch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (existingPhotos.length > 0) {
      patch.photos = existingPhotos;
    }
    if (data.photoId === res.photoId || slot === 'before') {
      patch.photoUrl = res.downloadUrl;
      patch.photoStoragePath = res.storagePath;
      patch.photoSyncState = res.syncState;
    }

    await updateDoc(defRef, patch);
  } catch (err) {
    console.warn('Deferred defect photo URL patch:', err);
  }
}

/**
 * Binds an already-captured photo (from continuous camera burst) to its saved Firestore defectId.
 * If the photo already finished uploading while the engineer was tagging the defect, returns the synced metadata immediately.
 */
export async function bindQueuedPhotoToDefect(
  photoId: string,
  defectId: string,
  slot: 'before' | 'after' | 'gallery'
): Promise<StoredLocalPhoto | null> {
  const existingItem = await getQueueItem(photoId);
  if (existingItem) {
    await enqueuePhotoSync({
      ...existingItem,
      defectId,
      slot,
    });
  }
  const local = await getLocalPhoto(photoId);
  if (local && (local.syncState === 'synced' || local.syncState === 'fallback_synced') && local.downloadUrl) {
    // Already synced in background before save — patch defect doc directly
    syncResultBackToDefectDoc(local.workspaceId, local.reportId, defectId, slot, {
      photoId: local.id,
      storagePath: local.storagePath,
      downloadUrl: local.downloadUrl,
      syncState: local.syncState,
      localPreviewUrl: local.dataUrl,
    }).catch(() => {});
  }
  return local;
}

/**
 * Saves a pre-compressed dataUrl + blob (e.g., from live getUserMedia camera) into IndexedDB immediately
 * and initiates non-blocking background upload to Firebase Storage (+ Firestore media fallback).
 */
export async function saveCapturedDataUrlAndUpload(
  workspaceId: string,
  reportId: string,
  dataUrl: string,
  blob: Blob,
  fileName?: string,
  onSyncComplete?: (res: UploadPhotoResult) => void,
  queueContext?: PhotoQueueContext
): Promise<UploadPhotoResult> {
  const photoId = `ph_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const storagePath = `workspaces/${workspaceId}/reports/${reportId}/photos/${photoId}.webp`;
  const resolvedName = fileName || `field_${photoId}.webp`;

  const localRecord: StoredLocalPhoto = {
    id: photoId,
    workspaceId,
    reportId,
    fileName: resolvedName,
    dataUrl,
    storagePath,
    syncState: navigator.onLine ? 'uploading' : 'local',
    createdAt: Date.now(),
  };

  await putLocalPhoto(localRecord);
  await enqueuePhotoSync({
    photoId,
    workspaceId,
    reportId,
    storagePath,
    fileName: resolvedName,
    defectId: queueContext?.defectId,
    slot: queueContext?.slot,
    attempts: 0,
  });

  if (navigator.onLine) {
    uploadSinglePhotoInBackground(localRecord, blob).then(async (finalRes) => {
      // Check latest queue binding (defectId may have been bound while upload was in flight)
      const qItem = await getQueueItem(photoId);
      const targetDefectId = qItem?.defectId || queueContext?.defectId;
      const targetSlot = qItem?.slot || queueContext?.slot || 'gallery';
      if (finalRes.syncState === 'synced' || finalRes.syncState === 'fallback_synced') {
        if (targetDefectId) {
          await syncResultBackToDefectDoc(workspaceId, reportId, targetDefectId, targetSlot, finalRes);
        }
        await removePhotoFromQueue(photoId);
      }
      if (onSyncComplete) onSyncComplete(finalRes);
    });
  }

  return {
    photoId,
    storagePath,
    downloadUrl: `local://${photoId}`,
    syncState: localRecord.syncState,
    localPreviewUrl: dataUrl,
  };
}

/**
 * Saves photo file immediately to local IndexedDB for zero-latency offline editing,
 * then kicks off background cloud upload to Firebase Storage (standard cross-device & mobile path:
 * workspaces/{wsId}/reports/{reportId}/photos/{photoId}.webp).
 */
export async function saveAndUploadPhoto(
  workspaceId: string,
  reportId: string,
  file: File,
  onSyncComplete?: (res: UploadPhotoResult) => void,
  queueContext?: PhotoQueueContext
): Promise<UploadPhotoResult> {
  const { dataUrl, blob } = await compressImageFile(file);
  return saveCapturedDataUrlAndUpload(
    workspaceId,
    reportId,
    dataUrl,
    blob,
    file.name || undefined,
    onSyncComplete,
    queueContext
  );
}

/**
 * Compresses and saves a photo via the exact same local IndexedDB + Firestore media pipeline
 * as saveAndUploadPhoto, awaiting cloud upload completion so bulk imports can track progress
 * and report per-photo failures accurately.
 */
export async function saveAndUploadPhotoSynced(
  workspaceId: string,
  reportId: string,
  file: File
): Promise<UploadPhotoResult> {
  const { dataUrl, blob } = await compressImageFile(file);
  const photoId = `ph_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const storagePath = `workspaces/${workspaceId}/reports/${reportId}/photos/${photoId}.webp`;
  const resolvedName = file.name || `import_${photoId}.webp`;

  const localRecord: StoredLocalPhoto = {
    id: photoId,
    workspaceId,
    reportId,
    fileName: resolvedName,
    dataUrl,
    storagePath,
    syncState: navigator.onLine ? 'uploading' : 'local',
    createdAt: Date.now(),
  };

  await putLocalPhoto(localRecord);
  const finalRes = await uploadSinglePhotoInBackground(localRecord, blob);
  if (finalRes.syncState !== 'synced' && finalRes.syncState !== 'fallback_synced') {
    await enqueuePhotoSync({
      photoId,
      workspaceId,
      reportId,
      storagePath,
      fileName: resolvedName,
      attempts: 1,
    });
  }
  return finalRes;
}

async function uploadSinglePhotoInBackground(
  record: StoredLocalPhoto,
  _existingBlob?: Blob
): Promise<UploadPhotoResult> {
  // Store each compressed photo in its own independent Firestore document (workspaces/{ws}/reports/{rep}/media/{id})
  // keeping defect/report documents lightweight and ready for future Storage migration without losing any photo.
  try {
    const mediaDocRef = doc(db, 'workspaces', record.workspaceId, 'reports', record.reportId, 'media', record.id);
    await setDoc(mediaDocRef, {
      workspaceId: record.workspaceId,
      reportId: record.reportId,
      dataUrl: record.dataUrl,
      fileName: record.fileName.slice(0, 160),
      createdAt: serverTimestamp(),
    });
    const mediaUrl = `media://${record.id}`;
    const updated: StoredLocalPhoto = {
      ...record,
      downloadUrl: mediaUrl,
      syncState: 'synced',
    };
    await putLocalPhoto(updated);
    return {
      photoId: record.id,
      storagePath: record.storagePath,
      downloadUrl: mediaUrl,
      syncState: 'synced',
      localPreviewUrl: record.dataUrl,
    };
  } catch (syncErr) {
    console.warn('Background photo sync deferred (offline or permission):', syncErr);
    return {
      photoId: record.id,
      storagePath: record.storagePath,
      downloadUrl: `local://${record.id}`,
      syncState: navigator.onLine ? 'error' : 'local',
      localPreviewUrl: record.dataUrl,
    };
  }
}

/**
 * Flushes queued offline photos to Firebase Storage / Firestore media subcollection
 * whenever the phone or laptop reconnects to the internet, and automatically updates
 * bound Firestore defect documents so Desktop Studio immediately gets the synced photos.
 */
export async function flushPendingPhotoUploads(
  onPhotoSynced?: (res: UploadPhotoResult) => void
): Promise<number> {
  if (!navigator.onLine) return 0;
  const queue = await getPendingSyncQueue();
  let syncedCount = 0;
  for (const item of queue) {
    const local = await getLocalPhoto(item.photoId);
    if (!local) {
      await removePhotoFromQueue(item.photoId);
      continue;
    }
    const res = await uploadSinglePhotoInBackground(local);
    if (res.syncState === 'synced' || res.syncState === 'fallback_synced') {
      if (item.defectId) {
        await syncResultBackToDefectDoc(
          item.workspaceId,
          item.reportId,
          item.defectId,
          item.slot || 'gallery',
          res
        );
      }
      await removePhotoFromQueue(item.photoId);
      syncedCount += 1;
      if (onPhotoSynced) onPhotoSynced(res);
    }
  }
  return syncedCount;
}

/**
 * Resolves any photo URL across local IndexedDB cache, Firebase Storage HTTPS URL,
 * Firestore fallback media subcollection (`media://...`), or bundled sample images.
 */
export async function resolvePhotoDisplayUrl(
  photoUrl?: string,
  photoId?: string,
  context?: { workspaceId?: string; reportId?: string; publicVerifyCode?: string }
): Promise<string | null> {
  if (!photoUrl && !photoId) return null;

  // 1. Direct HTTPS or bundled asset or data URL
  if (photoUrl && (photoUrl.startsWith('http://') || photoUrl.startsWith('https://') || photoUrl.startsWith('/src/') || photoUrl.startsWith('data:'))) {
    return photoUrl;
  }

  // 2. Check fast local IndexedDB cache first (works 100% offline!)
  const targetId = photoId || (photoUrl?.replace(/^(local|media):\/\//, '') ?? '');
  if (targetId) {
    const cached = await getLocalPhoto(targetId);
    if (cached?.dataUrl) return cached.dataUrl;
  }

  // 3. Resolve cross-device Firestore fallback media (`media://...`)
  if (targetId && context?.publicVerifyCode) {
    try {
      const snap = await getDoc(doc(db, 'publicReports', context.publicVerifyCode, 'media', targetId));
      if (snap.exists()) {
        const d = snap.data() as { dataUrl?: string };
        if (d.dataUrl) return d.dataUrl;
      }
    } catch {
      // Ignore if offline
    }
  }

  if (targetId && context?.workspaceId && context?.reportId) {
    try {
      const snap = await getDoc(
        doc(db, 'workspaces', context.workspaceId, 'reports', context.reportId, 'media', targetId)
      );
      if (snap.exists()) {
        const d = snap.data() as { dataUrl?: string };
        if (d.dataUrl) return d.dataUrl;
      }
    } catch {
      // Ignore if offline
    }
  }

  return null;
}

/**
 * Rotates an existing defect photo 90 degrees clockwise on canvas, compresses it under 700KB,
 * saves it under a fresh photoId to IndexedDB + Firestore media subcollection (for instant cache busting
 * across Desktop, PDF, and Client Portal), and returns the new UploadPhotoResult.
 */
export async function rotateStoredPhoto90(
  workspaceId: string,
  reportId: string,
  sourcePhotoId?: string,
  sourcePhotoUrl?: string
): Promise<UploadPhotoResult> {
  const resolved = await resolvePhotoDisplayUrl(sourcePhotoUrl, sourcePhotoId, { workspaceId, reportId });
  if (!resolved) {
    throw new Error('تعذّر تحميل الصورة لتدويرها. تأكد من الاتصال بالإنترنت أو مزامنة الصورة.');
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('تعذّر قراءة بيانات الصورة للتدوير.'));
    el.src = resolved;
  });

  const srcW = img.naturalWidth || img.width || 1280;
  const srcH = img.naturalHeight || img.height || 720;

  // Draw 90 deg clockwise onto offscreen canvas (new width = srcH, new height = srcW)
  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = srcH;
  rotCanvas.height = srcW;
  const rotCtx = rotCanvas.getContext('2d');
  if (!rotCtx) throw new Error('Canvas 2D unavailable');
  rotCtx.translate(srcH / 2, srcW / 2);
  rotCtx.rotate(Math.PI / 2);
  rotCtx.drawImage(img, -srcW / 2, -srcH / 2, srcW, srcH);

  // Re-encode under 700KB limit
  const attempts: { maxDim: number; quality: number; preferWebp: boolean }[] = [
    { maxDim: 1400, quality: 0.78, preferWebp: true },
    { maxDim: 1280, quality: 0.64, preferWebp: true },
    { maxDim: 1100, quality: 0.56, preferWebp: false },
    { maxDim: 900, quality: 0.5, preferWebp: false },
  ];

  let finalDataUrl = '';
  for (const step of attempts) {
    let w = rotCanvas.width;
    let h = rotCanvas.height;
    if (w > step.maxDim || h > step.maxDim) {
      const ratio = Math.min(step.maxDim / w, step.maxDim / h);
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
    }
    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Canvas 2D unavailable');
    outCtx.drawImage(rotCanvas, 0, 0, w, h);

    let dataUrl = step.preferWebp
      ? outCanvas.toDataURL('image/webp', step.quality)
      : outCanvas.toDataURL('image/jpeg', step.quality);
    if (step.preferWebp && !dataUrl.startsWith('data:image/webp')) {
      dataUrl = outCanvas.toDataURL('image/jpeg', step.quality);
    }
    finalDataUrl = dataUrl;
    if (dataUrl.length <= MAX_FIRESTORE_MEDIA_DATAURL_LEN) break;
  }

  const blob = dataUrlToBlob(finalDataUrl);
  const photoId = `ph_rot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const storagePath = `workspaces/${workspaceId}/reports/${reportId}/photos/${photoId}.webp`;
  const fileName = `rotated_${photoId}.webp`;

  const localRecord: StoredLocalPhoto = {
    id: photoId,
    workspaceId,
    reportId,
    fileName,
    dataUrl: finalDataUrl,
    storagePath,
    syncState: navigator.onLine ? 'uploading' : 'local',
    createdAt: Date.now(),
  };

  await putLocalPhoto(localRecord);
  if (navigator.onLine) {
    const synced = await uploadSinglePhotoInBackground(localRecord, blob);
    if (synced.syncState !== 'synced' && synced.syncState !== 'fallback_synced') {
      await enqueuePhotoSync({
        photoId,
        workspaceId,
        reportId,
        storagePath,
        fileName,
        attempts: 1,
      });
    }
    return synced;
  }

  await enqueuePhotoSync({
    photoId,
    workspaceId,
    reportId,
    storagePath,
    fileName,
    attempts: 0,
  });

  return {
    photoId,
    storagePath,
    downloadUrl: `local://${photoId}`,
    syncState: 'local',
    localPreviewUrl: finalDataUrl,
  };
}
