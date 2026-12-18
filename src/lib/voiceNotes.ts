import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { DefectVoiceNote } from '../types/mudawwin';
import { updateDefectItem } from './mudawwinService';
import { getLocalPhoto, saveLocalMediaAndUpload } from './photoVault';
import { fetchCloudMediaDataUrl } from './mediaStore';

/** Media docs accept a data URL up to 750 000 characters (firestore.rules). */
const MAX_DATA_URL = 740000;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Saves a voice clip next to the report's photos (R2 key ws/{ws}/rep/{rep}/{id}) and links it on
 * the note. Offline the clip waits on the device and goes up with the photos when signal returns.
 */
export async function saveDefectVoiceNote(
  workspaceId: string,
  reportId: string,
  defectId: string,
  blob: Blob,
  mimeType: string,
  durationSec: number
): Promise<void> {
  const dataUrl = await blobToDataUrl(blob);
  if (dataUrl.length > MAX_DATA_URL) {
    throw new Error('التسجيل أطول من المسموح، سجّل مقطع أقصر');
  }
  const mediaId = `vn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
  // Kept on the device first, then uploaded to R2 by the same retrying queue as photos.
  await saveLocalMediaAndUpload(workspaceId, reportId, mediaId, dataUrl, `voice_${defectId}.${ext}`);
  const voiceNote: DefectVoiceNote = {
    mediaId,
    mimeType: mimeType.slice(0, 60),
    durationSec: Math.round(durationSec),
    createdAt: Date.now(),
  };
  void updateDefectItem(workspaceId, reportId, defectId, { voiceNote }).catch((err) =>
    console.warn('Voice note link deferred:', err)
  );
}

/** Reads a voice clip back as a playable data URL: device first, then R2, then the old Firestore copy. */
export async function loadVoiceNoteUrl(
  workspaceId: string,
  reportId: string,
  mediaId: string
): Promise<string | null> {
  const local = await getLocalPhoto(mediaId).catch(() => null);
  if (local?.dataUrl) return local.dataUrl;
  const fromCloud = await fetchCloudMediaDataUrl(workspaceId, reportId, mediaId);
  if (fromCloud) return fromCloud;
  const snap = await getDoc(doc(db, 'workspaces', workspaceId, 'reports', reportId, 'media', mediaId));
  if (!snap.exists()) return null;
  const d = snap.data() as { dataUrl?: string };
  return d.dataUrl || null;
}
