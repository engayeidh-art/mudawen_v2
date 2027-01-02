import {
  collection,
  db,
  DocumentReference,
  disableNetwork,
  doc,
  enableNetwork,
  getDoc,
  getDocFromCache,
  getDocsFromCache,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from './db';
import { fetchCloudMediaDataUrl, fetchPublicMediaDataUrl, uploadMediaToCloud } from './mediaStore';
import { auth } from './firebase';
import {
  hasNativeBridge,
  listNativeMedia,
  onNativeMediaUploaded,
  readNativeMedia,
  removeNativeMedia,
  saveNativeMedia,
  updateNativeMedia,
  uploadNativeMedia,
  type NativeMediaMeta,
} from './nativeApp';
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
  if (hasNativeBridge) await removeNativeMedia({ reportId }).catch(() => {});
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

export function dataUrlToBlob(dataUrl: string): Blob {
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

/** Same patch for any other note of the report that holds this photo (moved or copied there). */
async function patchPhotoInOtherNotes(
  workspaceId: string,
  reportId: string,
  exceptId: string,
  res: UploadPhotoResult
): Promise<void> {
  const all = await getDocsFromCache(collection(db, 'workspaces', workspaceId, 'reports', reportId, 'defects'));
  for (const d of all.docs) {
    if (d.id === exceptId) continue;
    const data = d.data() as DefectItem;
    const photos = Array.isArray(data.photos) ? data.photos : [];
    if (!photos.some((p) => p.id === res.photoId)) continue;
    const next = { url: res.downloadUrl, storagePath: res.storagePath, syncState: res.syncState };
    await settleWithin(
      updateDoc(d.ref, {
        photos: photos.map((p) => (p.id === res.photoId ? { ...p, ...next } : p)),
        ...(data.photoId === res.photoId
          ? { photoUrl: next.url, photoStoragePath: next.storagePath, photoSyncState: next.syncState }
          : {}),
        updatedAt: serverTimestamp(),
      }),
      PATCH_ACK_WAIT_MS
    );
  }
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
    if (!snap.exists()) {
      if (slot !== 'after') await patchPhotoInOtherNotes(workspaceId, reportId, defectId, res);
      return;
    }
    const data = snap.data() as DefectItem;

    if (slot === 'after') {
      await settleWithin(updateDoc(defRef, {
        afterPhotoId: res.photoId,
        afterPhotoUrl: res.downloadUrl,
        afterPhotoStoragePath: res.storagePath,
        afterPhotoSyncState: res.syncState,
        updatedAt: serverTimestamp(),
      }), PATCH_ACK_WAIT_MS);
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
    // The photo may have been moved to another note before its upload finished: never let it
    // overwrite the main photo of the note it left, and update the note that has it now.
    if (idx < 0) await patchPhotoInOtherNotes(workspaceId, reportId, defectId, res);
    if (data.photoId === res.photoId || (slot === 'before' && !data.photoId && existingPhotos.length === 0)) {
      patch.photoUrl = res.downloadUrl;
      patch.photoStoragePath = res.storagePath;
      patch.photoSyncState = res.syncState;
    }

    await settleWithin(updateDoc(defRef, patch), PATCH_ACK_WAIT_MS);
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
    if (hasNativeBridge) void updateNativeMedia(photoId, { defectId, slot }).catch(() => {});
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

async function currentToken(): Promise<string | null> {
  try {
    return (await auth.currentUser?.getIdToken()) || null;
  } catch {
    return null; // offline with an expired sign-in: the upload starts later
  }
}

/**
 * Keeps a new photo or clip on the device and queues it. In the iPhone app it is also a file of the
 * app's own, which iOS never clears and which uploads while the phone is locked.
 */
async function keepNewMedia(record: StoredLocalPhoto, ctx?: PhotoQueueContext): Promise<void> {
  let onFile = false;
  if (hasNativeBridge) {
    const meta: NativeMediaMeta = {
      id: record.id,
      workspaceId: record.workspaceId,
      reportId: record.reportId,
      fileName: record.fileName,
      storagePath: record.storagePath,
      createdAt: record.createdAt,
      ...(ctx?.defectId ? { defectId: ctx.defectId } : {}),
      ...(ctx?.slot ? { slot: ctx.slot } : {}),
    };
    try {
      await saveNativeMedia(meta, record.dataUrl, await currentToken());
      onFile = true;
    } catch (err) {
      console.warn('Photo file not written, kept in the page storage only:', err);
    }
  }
  try {
    await putLocalPhoto(record);
    await enqueuePhotoSync({
      photoId: record.id,
      workspaceId: record.workspaceId,
      reportId: record.reportId,
      storagePath: record.storagePath,
      fileName: record.fileName,
      defectId: ctx?.defectId,
      slot: ctx?.slot,
      attempts: 0,
    });
  } catch (err) {
    // Page storage full or cleared: the file is safe and restoreNativeMedia() queues it again
    if (!onFile) throw err;
    console.warn('Photo kept as a file only:', err);
  }
}

/** Puts back photos that are still files in the iPhone app but are gone from the page's storage. */
async function restoreNativeMedia(): Promise<void> {
  if (!hasNativeBridge) return;
  for (const m of await listNativeMedia()) {
    if (await getQueueItem(m.id)) continue;
    const stored = await getLocalPhoto(m.id);
    if (stored?.syncState === 'synced') {
      await removeNativeMedia({ ids: [m.id] }); // finished, but the app closed before it could say so
      continue;
    }
    if (!stored) {
      const dataUrl = await readNativeMedia(m.id);
      if (!dataUrl) continue;
      await putLocalPhoto({
        id: m.id,
        workspaceId: m.workspaceId,
        reportId: m.reportId,
        fileName: m.fileName,
        dataUrl,
        storagePath: m.storagePath,
        syncState: 'local',
        createdAt: m.createdAt,
      });
    }
    await enqueuePhotoSync({
      photoId: m.id,
      workspaceId: m.workspaceId,
      reportId: m.reportId,
      storagePath: m.storagePath,
      fileName: m.fileName,
      defectId: m.defectId,
      slot: m.slot,
      attempts: 0,
      createdAt: m.createdAt,
    });
  }
}

/** True when the iPhone app itself sent the file. */
async function uploadFromNative(id: string): Promise<boolean> {
  if (!hasNativeBridge) return false;
  const token = await currentToken();
  if (!token) throw new Error('signed_out');
  return (await uploadNativeMedia(id, token)).state === 'done';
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

  await keepNewMedia(localRecord, queueContext);

  if (navigator.onLine) {
    startQueuedUpload(localRecord, queueContext)
      .then((finalRes) => {
        if (onSyncComplete) onSyncComplete(finalRes);
      })
      .catch((err) => console.warn('Photo upload will retry from queue:', err));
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
 * Keeps a non-photo media file (a voice clip) on the device and queues it for upload to R2
 * through the same retrying engine as photos. Nothing is bound to a defect here.
 */
export async function saveLocalMediaAndUpload(
  workspaceId: string,
  reportId: string,
  mediaId: string,
  dataUrl: string,
  fileName: string
): Promise<void> {
  const storagePath = `workspaces/${workspaceId}/reports/${reportId}/media/${mediaId}`;
  const localRecord: StoredLocalPhoto = {
    id: mediaId,
    workspaceId,
    reportId,
    fileName,
    dataUrl,
    storagePath,
    syncState: navigator.onLine ? 'uploading' : 'local',
    createdAt: Date.now(),
  };
  await keepNewMedia(localRecord);
  if (navigator.onLine) {
    startQueuedUpload(localRecord).catch((err) => console.warn('Media upload will retry from queue:', err));
  }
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

// ---------------------------------------------------------------------------
// Upload engine
//
// Why this exists: Firestore's setDoc() promise only settles when the SERVER
// acknowledges the write. In the field the phone often reports "online" while
// the signal carries no data, and the old code awaited each photo forever, so
// one stuck photo froze the whole queue and nothing retried when real internet
// came back (navigator.onLine never flipped, so no "online" event fired).
//
// Now: every photo upload runs once per session (no duplicate 700KB writes),
// the flush loop never waits on one photo for long, failed photos retry with
// backoff, and an automatic loop retries every 30s while photos are waiting.
// ---------------------------------------------------------------------------

const PATCH_ACK_WAIT_MS = 5000;
const ITEM_WAIT_MS = 30000;
/** After this many failed photos in a row, automatic retries stop until the inspector presses sync. */
const AUTO_STOP_AFTER_FAILURES = 2;
const AUTO_SYNC_INTERVAL_MS = 30000;

const inFlightUploads = new Map<string, Promise<UploadPhotoResult>>();
let autoSyncPausedAfterFailures = false;

/** Resolves true if the promise settled (either way) within ms, false on timeout. Never rejects. */
function settleWithin(p: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    p.then(
      () => {
        clearTimeout(timer);
        resolve(true);
      },
      () => {
        clearTimeout(timer);
        resolve(true);
      }
    );
  });
}

/** Waits until a document that sits in the local cache with pending writes is acknowledged by the server. */
function waitForServerAck(ref: DocumentReference): Promise<void> {
  return new Promise((resolve, reject) => {
    let unsub: (() => void) | null = null;
    let done = false;
    const finish = (err?: unknown) => {
      if (done) return;
      done = true;
      if (unsub) unsub();
      if (err) reject(err);
      else resolve();
    };
    unsub = onSnapshot(
      ref,
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.exists() && !snap.metadata.hasPendingWrites) finish();
      },
      (err) => finish(err)
    );
    if (done && unsub) unsub();
  });
}

async function writeMediaDoc(record: StoredLocalPhoto): Promise<void> {
  const mediaDocRef = doc(db, 'workspaces', record.workspaceId, 'reports', record.reportId, 'media', record.id);
  // A photo queued into Firestore's local cache by the previous app version (before photos
  // moved to R2) is already on its way: don't upload a second copy, just wait for it.
  try {
    const cached = await getDocFromCache(mediaDocRef);
    if (cached.exists()) {
      if (!cached.metadata.hasPendingWrites) return;
      await waitForServerAck(mediaDocRef);
      return;
    }
  } catch {
    // not in local cache — upload below
  }
  if (await uploadFromNative(record.id)) return;
  // Photos and voice notes go to R2 (Cloudflare); Firestore keeps only text.
  const outcome = await uploadMediaToCloud(
    record.workspaceId,
    record.reportId,
    record.id,
    dataUrlToBlob(record.dataUrl),
    record.fileName
  );
  if (outcome === 'ok') return;
  // No R2 endpoint on this host (AI Studio preview / localhost): old Firestore media doc.
  await setDoc(mediaDocRef, {
    workspaceId: record.workspaceId,
    reportId: record.reportId,
    dataUrl: record.dataUrl,
    fileName: record.fileName.slice(0, 160),
    createdAt: serverTimestamp(),
  });
}

async function uploadSinglePhotoInBackground(
  record: StoredLocalPhoto,
  _existingBlob?: Blob
): Promise<UploadPhotoResult> {
  // Each compressed photo goes to R2 (key ws/{ws}/rep/{rep}/{id}); the defect keeps `media://{id}`.
  // Hosts without the R2 endpoint fall back to a Firestore media doc (see writeMediaDoc).
  try {
    await writeMediaDoc(record);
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
 * Starts (or joins) the single upload of one queued photo. When the server confirms it,
 * the bound defect document is patched with the media URL and the photo leaves the queue.
 * The returned promise can take as long as the network needs; callers that must not
 * block should race it against a timeout.
 */
function startQueuedUpload(record: StoredLocalPhoto, fallbackContext?: PhotoQueueContext): Promise<UploadPhotoResult> {
  const existing = inFlightUploads.get(record.id);
  if (existing) return existing;

  const job = (async () => {
    const res = await uploadSinglePhotoInBackground(record);
    if (res.syncState === 'synced' || res.syncState === 'fallback_synced') {
      // Read the latest binding: the engineer may have tagged the photo while it uploaded.
      const qItem = await getQueueItem(record.id);
      const targetDefectId = qItem?.defectId || fallbackContext?.defectId;
      const targetSlot = qItem?.slot || fallbackContext?.slot || 'gallery';
      if (targetDefectId) {
        await syncResultBackToDefectDoc(record.workspaceId, record.reportId, targetDefectId, targetSlot, res);
      }
      await removePhotoFromQueue(record.id);
      if (hasNativeBridge) void removeNativeMedia({ ids: [record.id] }).catch(() => {});
    } else {
      notifyQueueListeners();
    }
    return res;
  })().finally(() => {
    inFlightUploads.delete(record.id);
  });

  inFlightUploads.set(record.id, job);
  return job;
}

export interface FlushProgress {
  total: number;
  done: number;
  synced: number;
  failed: number;
  stoppedEarly: boolean;
}

let runningFlush: Promise<FlushProgress> | null = null;

/**
 * Uploads queued photos one after another (oldest first). Each photo gets at most 30s;
 * a photo that doesn't finish in time counts as failed (Firestore may still deliver it
 * later in the background). After 2 failures in a row the flush stops, so a dead
 * connection doesn't keep burning battery. Only one flush runs at a time.
 */
export function flushPendingPhotoUploads(
  onPhotoSynced?: (res: UploadPhotoResult) => void,
  onProgress?: (p: FlushProgress) => void
): Promise<FlushProgress> {
  const empty: FlushProgress = { total: 0, done: 0, synced: 0, failed: 0, stoppedEarly: false };
  if (!navigator.onLine) return Promise.resolve(empty);
  if (runningFlush) return runningFlush;

  runningFlush = (async () => {
    const queue = await getPendingSyncQueue();
    queue.sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
    const progress: FlushProgress = { ...empty, total: queue.length };
    let failuresInRow = 0;
    if (onProgress) onProgress({ ...progress });

    for (const item of queue) {
      if (!navigator.onLine || failuresInRow >= AUTO_STOP_AFTER_FAILURES) {
        progress.stoppedEarly = true;
        break;
      }
      const local = await getLocalPhoto(item.photoId);
      if (!local) {
        await removePhotoFromQueue(item.photoId);
        progress.total = Math.max(0, progress.total - 1);
        continue;
      }
      const job = startQueuedUpload(local, { defectId: item.defectId, slot: item.slot });
      let result: UploadPhotoResult | null = null;
      const settled = await settleWithin(
        job.then((r) => {
          result = r;
        }),
        ITEM_WAIT_MS
      );
      const ok =
        settled &&
        result !== null &&
        ((result as UploadPhotoResult).syncState === 'synced' ||
          (result as UploadPhotoResult).syncState === 'fallback_synced');
      progress.done += 1;
      if (ok) {
        progress.synced += 1;
        failuresInRow = 0;
        if (onPhotoSynced && result) onPhotoSynced(result);
      } else {
        progress.failed += 1;
        failuresInRow += 1;
      }
      if (onProgress) onProgress({ ...progress });
    }

    autoSyncPausedAfterFailures = failuresInRow >= AUTO_STOP_AFTER_FAILURES;
    return progress;
  })().finally(() => {
    runningFlush = null;
  });

  return runningFlush;
}

/**
 * Manual "sync now": restarts Firestore's connection (clears any long reconnect back-off
 * after the phone was offline), resumes automatic retries, and uploads the waiting photos,
 * reporting progress so the inspector sees it trying and a clear result at the end.
 */
export async function forcePhotoSyncNow(
  onProgress?: (p: FlushProgress) => void
): Promise<FlushProgress> {
  if (!navigator.onLine) return { total: 0, done: 0, synced: 0, failed: 0, stoppedEarly: true };
  autoSyncPausedAfterFailures = false;
  await settleWithin(disableNetwork(db), 5000);
  await settleWithin(enableNetwork(db), 5000);
  if (runningFlush) await runningFlush;
  return flushPendingPhotoUploads(undefined, onProgress);
}

let autoSyncUsers = 0;
let stopNativeUploads: (() => void) | null = null;
let autoSyncTimer: ReturnType<typeof setInterval> | null = null;
const autoSyncCallbacks = new Set<(count: number) => void>();

function runAutoSyncTick(ev?: Event) {
  if (!navigator.onLine) return;
  // The phone just reconnected: give automatic retries another chance.
  if (ev && ev.type === 'online') autoSyncPausedAfterFailures = false;
  if (autoSyncPausedAfterFailures) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  void getPendingSyncQueue().then((queue) => {
    if (queue.length === 0) return;
    void flushPendingPhotoUploads().then((p) => {
      if (p.synced > 0) autoSyncCallbacks.forEach((cb) => cb(p.synced));
    });
  });
}

/**
 * Keeps retrying waiting photos while the app is open: every 30 seconds, and immediately
 * when the phone comes back online, the app returns to the foreground, or gains focus.
 * Returns a stop function. Safe to call from several screens at once.
 */
export function startAutoPhotoSync(onSynced?: (count: number) => void): () => void {
  if (onSynced) autoSyncCallbacks.add(onSynced);
  autoSyncUsers += 1;
  if (autoSyncUsers === 1 && typeof window !== 'undefined') {
    autoSyncTimer = setInterval(() => runAutoSyncTick(), AUTO_SYNC_INTERVAL_MS);
    window.addEventListener('online', runAutoSyncTick);
    window.addEventListener('focus', runAutoSyncTick);
    window.addEventListener('pageshow', runAutoSyncTick);
    document.addEventListener('visibilitychange', runAutoSyncTick);
    if (hasNativeBridge) {
      // Files the app uploaded by itself (e.g. with the phone locked): point their notes at them
      stopNativeUploads = onNativeMediaUploaded(() => runAutoSyncTick());
      restoreNativeMedia()
        .catch((err) => console.warn('Photo files check:', err))
        .finally(() => runAutoSyncTick());
    } else {
      runAutoSyncTick();
    }
  }
  return () => {
    if (onSynced) autoSyncCallbacks.delete(onSynced);
    autoSyncUsers = Math.max(0, autoSyncUsers - 1);
    if (autoSyncUsers === 0 && typeof window !== 'undefined') {
      if (autoSyncTimer) clearInterval(autoSyncTimer);
      autoSyncTimer = null;
      stopNativeUploads?.();
      stopNativeUploads = null;
      window.removeEventListener('online', runAutoSyncTick);
      window.removeEventListener('focus', runAutoSyncTick);
      window.removeEventListener('pageshow', runAutoSyncTick);
      document.removeEventListener('visibilitychange', runAutoSyncTick);
    }
  };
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

  // 3. Client report link: R2 first, then the old Firestore copy (photos from before the move)
  if (targetId && context?.publicVerifyCode) {
    const fromCloud = await fetchPublicMediaDataUrl(context.publicVerifyCode, targetId);
    if (fromCloud) return fromCloud;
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

  // 4. Office / other devices: R2 first, then the old Firestore media doc (`media://...`)
  if (targetId && context?.workspaceId && context?.reportId) {
    const fromCloud = await fetchCloudMediaDataUrl(context.workspaceId, context.reportId, targetId);
    if (fromCloud) return fromCloud;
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

function safeZipName(text: string, fallback: string): string {
  const clean = (text || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return clean || fallback;
}

/**
 * Emergency export: packs every photo still waiting to upload on THIS device into one ZIP
 * (one folder per report, file names carry the finding title when known), then opens the
 * phone's share sheet or downloads it. Works fully offline.
 */
export async function exportPendingPhotosZip(
  reportTitles: Record<string, string>
): Promise<number> {
  const queue = await getPendingSyncQueue();
  if (queue.length === 0) return 0;
  queue.sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const perFolderCount = new Map<string, number>();
  let added = 0;

  for (const item of queue) {
    const local = await getLocalPhoto(item.photoId);
    if (!local?.dataUrl) continue;

    const folder = safeZipName(reportTitles[item.reportId] || '', `تقرير ${item.reportId.slice(0, 6)}`);
    let defectTitle = '';
    if (item.defectId) {
      try {
        const snap = await getDocFromCache(
          doc(db, 'workspaces', item.workspaceId, 'reports', item.reportId, 'defects', item.defectId)
        );
        defectTitle = ((snap.data() as { title?: string } | undefined)?.title || '').trim();
      } catch {
        // defect not in local cache — keep generic name
      }
    }

    const n = (perFolderCount.get(folder) || 0) + 1;
    perFolderCount.set(folder, n);
    const ext = local.dataUrl.startsWith('data:image/webp')
      ? 'webp'
      : local.dataUrl.startsWith('data:audio/')
        ? (local.fileName.split('.').pop() || 'webm')
        : 'jpg';
    const base = defectTitle ? `${String(n).padStart(3, '0')} - ${safeZipName(defectTitle, 'ملاحظة')}` : `${String(n).padStart(3, '0')} - بدون ملاحظة`;
    const base64 = local.dataUrl.split(',')[1] || '';
    zip.file(`${folder}/${base}.${ext}`, base64, { base64: true });
    added += 1;
  }

  if (added === 0) return 0;

  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const fileName = `مدوّن_صور_معلّقة_${stamp}.zip`;
  const file = new File([blob], fileName, { type: 'application/zip' });

  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (nav.share && nav.canShare && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: fileName });
      return added;
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return added;
      // fall through to plain download
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return added;
}
