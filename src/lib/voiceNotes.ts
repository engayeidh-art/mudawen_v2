import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { DefectVoiceNote } from '../types/mudawwin';
import { updateDefectItem } from './mudawwinService';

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
 * Saves a voice clip next to the report's photos (workspaces/{ws}/reports/{rep}/media/{id}) and
 * links it on the note. Writes are not awaited on the server: offline they wait in the local
 * Firestore cache and go up with the rest when the signal comes back.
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
  void setDoc(doc(db, 'workspaces', workspaceId, 'reports', reportId, 'media', mediaId), {
    workspaceId,
    reportId,
    dataUrl,
    fileName: `voice_${defectId}.${ext}`,
    createdAt: serverTimestamp(),
  }).catch((err) => console.warn('Voice note upload deferred:', err));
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

/** Reads a voice clip back as a playable data URL (local cache first when offline). */
export async function loadVoiceNoteUrl(
  workspaceId: string,
  reportId: string,
  mediaId: string
): Promise<string | null> {
  const snap = await getDoc(doc(db, 'workspaces', workspaceId, 'reports', reportId, 'media', mediaId));
  if (!snap.exists()) return null;
  const d = snap.data() as { dataUrl?: string };
  return d.dataUrl || null;
}
