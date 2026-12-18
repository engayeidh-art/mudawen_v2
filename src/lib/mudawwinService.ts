import {
  collection,
  deleteDoc,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  arrayRemove,
  arrayUnion,
  deleteField,
  limit,
  orderBy,
  query,
  Query,
  QueryDocumentSnapshot,
  QuerySnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  waitForPendingWrites,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  ActionType,
  ClientRecord,
  DefectItem,
  DefectPhoto,
  FindingType,
  InspectionCategoryId,
  InspectionReport,
  NotesLibraryData,
  PaymentRequest,
  PlatformBillingSettings,
  PromoOffer,
  PublicReport,
  PublicVerification,
  ReportTextDefaults,
  UserCustomization,
  SectionName,
  SubscriptionPlan,
  UserProfile,
  Workspace,
  WorkspaceRole,
} from '../types/mudawwin';
import {
  DEFAULT_BILLING_SETTINGS,
  DEFAULT_PLANS_SEED,
  DEFAULT_REPORT_TEXT_DEFAULTS,
  SAMPLE_IMAGES,
} from '../data/sbcCatalog';
import {
  DEFAULT_NOTES_LIBRARY_V5,
  actionTypeToLegacySeverity,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
  normalizeActionType,
  normalizeFindingType,
  normalizeSection,
} from '../data/notesLibraryV5';
import { dataUrlToBlob, deleteReportLocalPhotos, getLocalPhoto } from './photoVault';
import { cloudMediaExists, uploadMediaToCloud } from './mediaStore';
import { SUBSCRIPTION_DAYS, getSubscriptionStatus, pickCreditToSpend } from './subscription';

export const MAX_DEFECT_PHOTOS = 40;

const OPTIMISTIC_OFFLINE_WAIT_MS = 900;
let inFlightServerWritesCount = 0;
const serverSyncListeners = new Set<() => void>();

function notifyServerSyncListeners() {
  serverSyncListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  });
}

export function getInFlightServerWritesCount(): number {
  return inFlightServerWritesCount;
}

export function subscribeServerSyncState(listener: () => void): () => void {
  serverSyncListeners.add(listener);
  return () => {
    serverSyncListeners.delete(listener);
  };
}

export async function waitForServerSync(timeoutMs = 15000): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  try {
    await Promise.race([
      waitForPendingWrites(db),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('sync_timeout')), timeoutMs)
      ),
    ]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Executes a Firestore write safely in offline / weak-signal environments.
 * Firestore's persistentLocalCache writes to IndexedDB synchronously before the returned Promise
 * resolves (which waits for server ACK). Returning optimistically while offline or on stalled
 * connections prevents the field UI from freezing, while tracking unsynced server state.
 */
async function runOptimisticWrite(
  writePromise: Promise<unknown>,
  operationType: OperationType,
  path: string
): Promise<void> {
  inFlightServerWritesCount += 1;
  notifyServerSyncListeners();

  let settled = false;
  let capturedError: unknown = null;
  let hasError = false;

  const tracked = writePromise
    .then(() => {
      settled = true;
    })
    .catch((err) => {
      settled = true;
      hasError = true;
      capturedError = err;
      console.warn(`Deferred Firestore write warning (${operationType} ${path}):`, err);
    })
    .finally(() => {
      inFlightServerWritesCount = Math.max(0, inFlightServerWritesCount - 1);
      notifyServerSyncListeners();
    });

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }

  await Promise.race([
    tracked,
    new Promise<void>((resolve) => {
      setTimeout(() => {
        if (!settled) resolve();
      }, OPTIMISTIC_OFFLINE_WAIT_MS);
    }),
  ]);

  if (hasError) {
    handleFirestoreError(capturedError, operationType, path);
  }
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Generates an unguessable cryptographically random verification code (~80 bits of entropy)
 * formatted as MDW-XXXX-XXXX-XXXX-XXXX (length 23, unambiguous uppercase alphanumeric).
 */
export function generateVerifyCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const chars: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    chars.push(alphabet[bytes[i] % alphabet.length]);
  }
  return `MDW-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}`;
}

/**
 * Resolves Platform Owner status directly via Firestore security rules (`platformSettings/adminGate`)
 * so zero owner emails are ever hardcoded in frontend source code.
 */
export async function checkIsPlatformAdmin(): Promise<boolean> {
  try {
    await getDoc(doc(db, 'platformSettings', 'adminGate'));
    return true;
  } catch {
    return false;
  }
}

/**
 * Strips undefined keys cleanly so Firestore validation rules never see invalid fields.
 */
function cleanPayload<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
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

/**
 * Formats "floor::room" keys into grouped clean-room lists for Desktop, Print, Client Portal, and Export.
 */
export function groupCleanRoomsByFloor(cleanRoomKeys?: string[]): { floor: string; rooms: string[] }[] {
  if (!cleanRoomKeys || cleanRoomKeys.length === 0) return [];
  const map = new Map<string, string[]>();
  for (const raw of cleanRoomKeys) {
    const [floor, room] = raw.split('::');
    if (!floor || !room) continue;
    if (!map.has(floor)) map.set(floor, []);
    const list = map.get(floor)!;
    if (!list.includes(room)) list.push(room);
  }
  return Array.from(map.entries()).map(([floor, rooms]) => ({ floor, rooms }));
}

export async function toggleInspectedCleanRoom(
  workspaceId: string,
  report: InspectionReport,
  floor: string,
  room: string,
  markClean: boolean
): Promise<string[]> {
  const key = `${floor}::${room}`;
  const current = report.inspectedCleanRooms || [];
  const next = markClean
    ? Array.from(new Set([...current, key])).slice(0, 80)
    : current.filter((k) => k !== key);
  await updateReportFields(workspaceId, report.id, { inspectedCleanRooms: next });
  return next;
}

// ==================== ONBOARDING & LOCKED ENGINEER IDENTITY ====================

export async function completeEngineerOnboarding(params: {
  uid: string;
  email: string;
  fullName: string;
  sceNumber: string;
  phone: string;
  specialty: string;
}): Promise<{ profile: UserProfile; workspace: Workspace }> {
  const workspaceId = makeId('ws');
  const workspaceName = `م. ${params.fullName.trim()}`;

  const batch = writeBatch(db);

  const wsRef = doc(db, 'workspaces', workspaceId);
  const wsPayload = {
    name: workspaceName.slice(0, 120),
    type: 'solo' as const,
    ownerId: params.uid,
    memberIds: [params.uid],
    memberRoles: { [params.uid]: 'owner' as WorkspaceRole },
    invitedEmails: [],
    invitedRoles: {},
    planId: 'starter_trial',
    planName: 'الباقة التجريبية المجانية',
    reportCredits: 2,
    maxMembers: 1,
    subscriptionExpiresAt: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  batch.set(wsRef, wsPayload);

  const userRef = doc(db, 'users', params.uid);
  const userPayload = {
    uid: params.uid,
    email: params.email.toLowerCase(),
    fullName: params.fullName.trim().slice(0, 120),
    sceNumber: params.sceNumber.trim().slice(0, 40),
    phone: params.phone.trim().slice(0, 30),
    identityLocked: true,
    specialty: params.specialty.trim().slice(0, 80),
    officeName: '',
    stampDataUrl: '',
    activeWorkspaceId: workspaceId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  batch.set(userRef, userPayload);

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${params.uid}`);
  }

  return {
    profile: { ...userPayload, createdAt: null, updatedAt: null },
    workspace: { id: workspaceId, ...wsPayload, createdAt: null, updatedAt: null },
  };
}

export async function updateUnlockedProfileFields(
  uid: string,
  updates: {
    specialty?: string;
    activeWorkspaceId?: string;
    reportTextDefaults?: ReportTextDefaults;
    customization?: UserCustomization;
  }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(
      doc(db, 'users', uid),
      cleanPayload({
        ...updates,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function submitIdentityChangeRequest(params: {
  profile: UserProfile;
  requestedFullName: string;
  requestedSceNumber: string;
  requestedPhone: string;
  reason: string;
}): Promise<string> {
  const reqId = makeId('pcr');
  const path = `profileChangeRequests/${reqId}`;
  try {
    await setDoc(doc(db, 'profileChangeRequests', reqId), {
      userId: params.profile.uid,
      userEmail: params.profile.email,
      currentFullName: params.profile.fullName,
      currentSceNumber: params.profile.sceNumber,
      currentPhone: params.profile.phone,
      requestedFullName: params.requestedFullName.trim().slice(0, 120),
      requestedSceNumber: params.requestedSceNumber.trim().slice(0, 40),
      requestedPhone: params.requestedPhone.trim().slice(0, 30),
      reason: params.reason.trim().slice(0, 500),
      status: 'pending',
      adminNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return reqId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// ==================== REPORTS & DEFECTS ====================

export async function createInspectionReport(
  workspaceId: string,
  profile: UserProfile,
  initial: {
    title: string;
    propertyType: string;
    city: string;
    district: string;
    deedNumber: string;
    buildingAgeYears: number;
    areaSqm: number;
    clientName: string;
    clientPhone: string;
    clientId?: string;
    inspectionDate: string;
    withSampleDefects?: boolean;
    noRooms?: boolean;
    clientProjectId?: string;
    clientProjectName?: string;
  }
): Promise<string> {
  const reportId = makeId('rep');
  const reportRef = doc(db, 'workspaces', workspaceId, 'reports', reportId);

  const reportPayload = {
    workspaceId,
    createdByUid: profile.uid,
    assignedReviewerUid: '',
    title: initial.title.trim().slice(0, 180),
    propertyType: initial.propertyType,
    city: initial.city,
    district: initial.district.trim().slice(0, 80),
    deedNumber: initial.deedNumber.trim().slice(0, 60),
    buildingAgeYears: Number(initial.buildingAgeYears) || 0,
    areaSqm: Number(initial.areaSqm) || 0,
    clientId: initial.clientId || '',
    clientName: initial.clientName.trim().slice(0, 120),
    clientPhone: initial.clientPhone.trim().slice(0, 30),
    inspectionDate: initial.inspectionDate || new Date().toISOString().slice(0, 10),
    followUpDate: '',
    status: 'draft' as const,
    groupingMode: 'room' as const,
    noRooms: Boolean(initial.noRooms),
    ...(initial.clientProjectId
      ? {
          clientProjectId: initial.clientProjectId,
          clientProjectName: (initial.clientProjectName || '').slice(0, 80),
        }
      : {}),
    customFloors: [],
    customRooms: [],
    roomSpaceTypes: {},
    inspectedCleanRooms: [],
    summaryNote: '',
    reviewerNote: '',
    verifyCode: '',
    creditConsumed: false,
    revisionNumber: 0,
    firstIssuedAt: '',
    lastReissuedAt: '',
    defectCount: initial.withSampleDefects ? 2 : 0,
    criticalCount: initial.withSampleDefects ? 1 : 0,
    resolvedCount: initial.withSampleDefects ? 1 : 0,
    engineerSnapshot: {
      fullName: profile.fullName,
      sceNumber: profile.sceNumber,
      phone: profile.phone,
      specialty: profile.specialty || 'هندسة مدنية',
      officeName: '',
    },
    reportTextDefaults: {
      defaultTitle: profile.reportTextDefaults?.defaultTitle || DEFAULT_REPORT_TEXT_DEFAULTS.defaultTitle,
      introduction: profile.reportTextDefaults?.introduction || DEFAULT_REPORT_TEXT_DEFAULTS.introduction,
      closingNote: profile.reportTextDefaults?.closingNote || DEFAULT_REPORT_TEXT_DEFAULTS.closingNote,
      termsAndScope: profile.reportTextDefaults?.termsAndScope || DEFAULT_REPORT_TEXT_DEFAULTS.termsAndScope,
    },
    followUpVisits: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const reportPath = `workspaces/${workspaceId}/reports/${reportId}`;
  try {
    await runOptimisticWrite(setDoc(reportRef, reportPayload), OperationType.CREATE, reportPath);

    if (initial.withSampleDefects) {
      const batch = writeBatch(db);
      const d1Id = makeId('def');
      const isApt = /شقة|شقه|apartment/i.test(initial.propertyType || '');
      batch.set(doc(db, 'workspaces', workspaceId, 'reports', reportId, 'defects', d1Id), {
        reportId,
        workspaceId,
        floor: isApt ? 'الشقة' : 'الدور الأرضي',
        room: initial.noRooms ? (isApt ? 'الشقة' : 'الدور الأرضي') : isApt ? 'المجلس' : 'مجلس الرجال',
        component: 'الجدران والدهانات',
        category: 'إنشاء',
        section: 'إنشاء',
        actionType: 'طارئ',
        findingType: 'عيب',
        title: 'تشقق إنشائي',
        description: 'تشقق عميق أو مائل في جدار المجلس قرب الكمرة الساقطة، قد يدل على حركة إنشائية تتطلب التحقق.',
        sbcCode: '',
        severity: 'critical',
        recommendation: 'يُنصح بتقييمه من مهندس إنشائي وتحديد سبب التشقق قبل المعالجة.',
        resolutionStatus: 'resolved',
        reviewComment: '',
        photoId: 'sample_crack',
        photoUrl: SAMPLE_IMAGES.crackBefore,
        photoStoragePath: '',
        photoSyncState: 'synced',
        afterPhotoId: 'sample_repaired',
        afterPhotoUrl: SAMPLE_IMAGES.repairedAfter,
        afterPhotoStoragePath: '',
        afterPhotoSyncState: 'synced',
        annotations: [
          { id: 'ann_1', type: 'arrow', x1: 0.28, y1: 0.25, x2: 0.45, y2: 0.45, color: '#DC2626', strokeWidth: 3 },
          { id: 'ann_2', type: 'pin', x1: 0.48, y1: 0.48, x2: 0.48, y2: 0.48, color: '#DC2626', strokeWidth: 3, pinNumber: 1 },
        ],
        orderIndex: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const d2Id = makeId('def');
      batch.set(doc(db, 'workspaces', workspaceId, 'reports', reportId, 'defects', d2Id), {
        reportId,
        workspaceId,
        floor: isApt ? 'الشقة' : 'الدور الأول',
        room: initial.noRooms ? (isApt ? 'الشقة' : 'الدور الأول') : 'دورة مياه 1',
        component: 'الأسقف',
        category: 'سباكة',
        section: 'سباكة',
        actionType: 'لازم',
        findingType: 'عيب',
        title: 'رطوبة أو تسريب بالسقف',
        description: 'بقع رطوبة أو آثار تسرب مياه في سقف دورة المياه، غالباً من التمديدات أو العزل في الدور العلوي.',
        sbcCode: '',
        severity: 'medium',
        recommendation: 'يُنصح بتحديد مصدر التسريب ومعالجته ثم إصلاح السقف وإعادة الدهان.',
        resolutionStatus: 'open',
        reviewComment: '',
        photoId: 'sample_moisture',
        photoUrl: SAMPLE_IMAGES.moistureBefore,
        photoStoragePath: '',
        photoSyncState: 'synced',
        afterPhotoId: '',
        afterPhotoUrl: '',
        afterPhotoStoragePath: '',
        afterPhotoSyncState: 'synced',
        annotations: [
          { id: 'ann_3', type: 'circle', x1: 0.32, y1: 0.26, x2: 0.68, y2: 0.56, color: '#DC2626', strokeWidth: 3 },
        ],
        orderIndex: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await runOptimisticWrite(batch.commit(), OperationType.CREATE, `${reportPath}/defects`);
    }

    return reportId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, reportPath);
  }
}

export async function updateReportFields(
  workspaceId: string,
  reportId: string,
  updates: Partial<InspectionReport>
): Promise<void> {
  const path = `workspaces/${workspaceId}/reports/${reportId}`;
  try {
    const safe = cleanPayload({ ...updates, updatedAt: serverTimestamp() });
    delete safe.id;
    delete safe.workspaceId;
    delete safe.createdByUid;
    delete safe.createdAt;
    await runOptimisticWrite(
      updateDoc(doc(db, 'workspaces', workspaceId, 'reports', reportId), safe),
      OperationType.UPDATE,
      path
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

async function deleteSubcollectionInBatches(
  workspaceId: string,
  reportId: string,
  subcol: 'defects' | 'media'
): Promise<void> {
  const colRef = collection(db, 'workspaces', workspaceId, 'reports', reportId, subcol);
  while (true) {
    const snap = await getDocs(query(colRef, limit(350)));
    if (snap.empty) break;
    const batch = writeBatch(db);
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit();
    if (snap.size < 350) break;
  }
}

export async function deleteDraftReport(workspaceId: string, reportId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/reports/${reportId}`;
  try {
    // 1. Cascade-delete all defects & media subcollection docs first so no orphan docs remain
    await deleteSubcollectionInBatches(workspaceId, reportId, 'defects');
    await deleteSubcollectionInBatches(workspaceId, reportId, 'media');
    // 2. Delete the report document itself
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'reports', reportId));
    // 3. Purge cached local photos & sync queue items for this report from IndexedDB
    await deleteReportLocalPhotos(reportId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function addDefectToReport(
  workspaceId: string,
  reportId: string,
  defect: Omit<DefectItem, 'id' | 'reportId' | 'workspaceId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const defectId = makeId('def');
  const path = `workspaces/${workspaceId}/reports/${reportId}/defects/${defectId}`;
  try {
    await runOptimisticWrite(
      setDoc(
        doc(db, 'workspaces', workspaceId, 'reports', reportId, 'defects', defectId),
        cleanPayload({
          ...defect,
          reportId,
          workspaceId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      ),
      OperationType.CREATE,
      path
    );
    return defectId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateDefectItem(
  workspaceId: string,
  reportId: string,
  defectId: string,
  updates: Partial<DefectItem>
): Promise<void> {
  const path = `workspaces/${workspaceId}/reports/${reportId}/defects/${defectId}`;
  try {
    const safe = cleanPayload({ ...updates, updatedAt: serverTimestamp() });
    delete safe.id;
    delete safe.reportId;
    delete safe.workspaceId;
    delete safe.createdAt;
    await runOptimisticWrite(
      updateDoc(doc(db, 'workspaces', workspaceId, 'reports', reportId, 'defects', defectId), safe),
      OperationType.UPDATE,
      path
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteDefectItem(
  workspaceId: string,
  reportId: string,
  defectId: string
): Promise<void> {
  const path = `workspaces/${workspaceId}/reports/${reportId}/defects/${defectId}`;
  try {
    await runOptimisticWrite(
      deleteDoc(doc(db, 'workspaces', workspaceId, 'reports', reportId, 'defects', defectId)),
      OperationType.DELETE,
      path
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Restores previously deleted or merged defects with their original IDs (used for Undo & Split Merge).
 */
export async function restoreDefectItems(
  workspaceId: string,
  reportId: string,
  defectsToRestore: DefectItem[]
): Promise<void> {
  if (defectsToRestore.length === 0) return;
  const CHUNK_SIZE = 350;
  try {
    for (let i = 0; i < defectsToRestore.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const item of defectsToRestore.slice(i, i + CHUNK_SIZE)) {
        const { id, createdAt: _c, updatedAt: _u, ...rest } = item;
        const ref = doc(db, 'workspaces', workspaceId, 'reports', reportId, 'defects', id || makeId('def'));
        batch.set(
          ref,
          cleanPayload({
            ...rest,
            reportId,
            workspaceId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
      await runOptimisticWrite(
        batch.commit(),
        OperationType.WRITE,
        `workspaces/${workspaceId}/reports/${reportId}/defects`
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspaceId}/reports/${reportId}/defects`);
  }
}

// ==================== DETERMINISTIC PRE-DELIVERY QA GATE ====================

export interface QACheckItem {
  id: string;
  label: string;
  passed: boolean;
  severity: 'blocker' | 'warning';
  detail: string;
}

export function runDeterministicQACheck(
  report: InspectionReport,
  defects: DefectItem[],
  profile: UserProfile,
  workspace: Workspace
): QACheckItem[] {
  const checks: QACheckItem[] = [];

  const hasIdentity = Boolean(profile.fullName && profile.sceNumber && profile.phone);
  checks.push({
    id: 'engineer_identity',
    label: 'اكتمال بيانات المهندس ورقم العضوية',
    passed: hasIdentity,
    severity: 'blocker',
    detail: hasIdentity ? `م. ${profile.fullName} · عضوية ${profile.sceNumber}` : 'بيانات المهندس غير مكتملة.',
  });

  const hasProperty = Boolean(report.title && report.city && report.clientName);
  checks.push({
    id: 'property_client',
    label: 'اكتمال بيانات العقار والعميل',
    passed: hasProperty,
    severity: 'blocker',
    detail: hasProperty ? `${report.propertyType || 'عقار'} · ${report.city} · العميل: ${report.clientName}` : 'يرجى إكمال اسم العميل والمدينة وعنوان التقرير.',
  });

  const hasDefects = defects.length > 0;
  checks.push({
    id: 'has_findings',
    label: 'وجود ملاحظات فحص مسجّلة',
    passed: hasDefects,
    severity: 'blocker',
    detail: hasDefects ? `تم تسجيل ${defects.length} ملاحظة هندسية` : 'لا توجد أي ملاحظات مسجلة في التقرير بعد.',
  });

  const urgentWithoutRec = defects.filter((d) => getDefectActionType(d) === 'طارئ' && !d.recommendation?.trim());
  checks.push({
    id: 'critical_recommendations',
    label: 'توصيات المعالجة للملاحظات الطارئة',
    passed: urgentWithoutRec.length === 0,
    severity: 'warning',
    detail:
      urgentWithoutRec.length === 0
        ? 'جميع الملاحظات الطارئة تتضمن توصيات معالجة هندسية.'
        : `يوجد ${urgentWithoutRec.length} ملاحظة طارئة بدون توصية معالجة.`,
  });

  const urgentWithoutPhoto = defects.filter((d) => getDefectActionType(d) === 'طارئ' && getDefectPhotos(d).length === 0);
  checks.push({
    id: 'critical_photos',
    label: 'إرفاق صور للملاحظات الطارئة',
    passed: urgentWithoutPhoto.length === 0,
    severity: 'warning',
    detail:
      urgentWithoutPhoto.length === 0
        ? 'جميع الملاحظات الطارئة مرفقة بالصور.'
        : `يوجد ${urgentWithoutPhoto.length} ملاحظة طارئة بدون صورة مرفقة.`,
  });

  const needsCredit = !report.creditConsumed;
  const usableCredits = getSubscriptionStatus(workspace).usableCredits;
  const hasCredit = !needsCredit || usableCredits >= 1;
  checks.push({
    id: 'credit_balance',
    label: needsCredit ? 'توفر رصيد للإصدار الأول (1 رصيد)' : 'إعادة إصدار مجانية (تم الخصم مسبقاً)',
    passed: hasCredit,
    severity: 'blocker',
    detail: needsCredit
      ? hasCredit
        ? `سيُخصم 1 رصيد عند أول إصدار (المتوفر حالياً: ${usableCredits})`
        : 'رصيد التقارير 0 — يرجى شحن الرصيد عبر الباقات قبل أول إصدار.'
      : `الإصدار رقم ${(report.revisionNumber || 1) + 1} — إعادة الإصدار والتحديث مجانية (0 رصيد).`,
  });

  return checks;
}

// ==================== ATOMIC PUBLISH & FREE RE-ISSUE SERVICE ====================

/**
 * Isolated billing/issuance service contract (ready for seamless Blaze Cloud Function swap).
 * Enforced server-side today by Firestore Security Rules (`getAfter` + immutable `creditConsumed`).
 * - First publish: atomically deducts 1 credit from workspace, locks `creditConsumed = true`, creates `publicReports/{verifyCode}`, logs -1 in creditLedger.
 * - Re-issue after edits/follow-up: updates `publicReports/{verifyCode}`, increments `revisionNumber`, deducts 0 credits!
 */
export async function issueOrReissueReport(params: {
  workspace: Workspace;
  report: InspectionReport;
  defects: DefectItem[];
  profile: UserProfile;
}): Promise<{ verifyCode: string; revisionNumber: number; creditDeducted: number }> {
  const { workspace, report, defects, profile } = params;
  const isFirstIssue = !report.creditConsumed;

  const creditStatus = getSubscriptionStatus(workspace);
  const spendFrom = pickCreditToSpend(creditStatus);
  if (isFirstIssue && !spendFrom) {
    throw new Error(
      creditStatus.expiredMonthlyCredits > 0
        ? 'انتهت صلاحية تقارير الباقة الشهرية (30 يوم). جدّد الاشتراك أو اشترِ حزمة تقارير من صفحة الاشتراكات.'
        : 'لا يوجد رصيد تقارير كافٍ للإصدار الأول. يرجى شحن الرصيد من صفحة الاشتراكات.'
    );
  }

  const nowIso = new Date().toISOString();
  const verifyCode = report.verifyCode && report.verifyCode.length >= 6 ? report.verifyCode : generateVerifyCode();
  const nextRevision = isFirstIssue ? 1 : (report.revisionNumber || 1) + 1;
  const firstIssuedAt = isFirstIssue ? nowIso : report.firstIssuedAt || nowIso;

  const criticalCount = defects.filter((d) => getDefectActionType(d) === 'طارئ').length;
  const resolvedCount = defects.filter((d) => d.resolutionStatus === 'resolved').length;

  const engineerSnapshot = {
    fullName: profile.fullName,
    sceNumber: profile.sceNumber,
    phone: profile.phone,
    specialty: profile.specialty || 'هندسة مدنية',
    officeName: '',
  };

  const normalizedLocked = {
    title: (report.title || '').trim().slice(0, 180),
    propertyType: report.propertyType || '',
    city: report.city || '',
    district: report.district || '',
    deedNumber: report.deedNumber || '',
    buildingAgeYears: Number(report.buildingAgeYears) || 0,
    areaSqm: Number(report.areaSqm) || 0,
    clientName: report.clientName || '',
    inspectionDate: report.inspectionDate || '',
  };

  const publicDocPayload = cleanPayload({
    verifyCode,
    reportId: report.id,
    workspaceId: workspace.id,
    ...normalizedLocked,
    followUpDate: report.followUpDate || '',
    groupingMode: report.groupingMode || 'room',
    inspectedCleanRooms: report.inspectedCleanRooms || [],
    summaryNote: report.summaryNote || '',
    reportTextDefaults: report.reportTextDefaults,
    followUpVisits: report.followUpVisits || [],
    revisionNumber: nextRevision,
    firstIssuedAt,
    lastReissuedAt: nowIso,
    engineerName: engineerSnapshot.fullName,
    engineerSceNumber: engineerSnapshot.sceNumber,
    engineerPhone: engineerSnapshot.phone,
    engineerSpecialty: engineerSnapshot.specialty,
    officeName: engineerSnapshot.officeName,
    // Company logo on the client report: subscribers only, snapshotted at issue time
    companyLogoDataUrl: creditStatus.isSubscriber ? workspace.companyLogoDataUrl || '' : '',
    companyName: creditStatus.isSubscriber ? workspace.companyName || '' : '',
    defectCount: defects.length,
    criticalCount,
    resolvedCount,
    isValid: true,
    updatedAt: serverTimestamp(),
  });

  const publicVerificationPayload = {
    verifyCode,
    workspaceId: workspace.id,
    reportId: report.id,
    engineerName: engineerSnapshot.fullName,
    firstIssuedAt,
    isValid: true,
    updatedAt: serverTimestamp(),
  };

  const publicRef = doc(db, 'publicReports', verifyCode);
  const publicVerifyRef = doc(db, 'publicVerifications', verifyCode);
  const reportRef = doc(db, 'workspaces', workspace.id, 'reports', report.id);
  const ledgerRef = doc(db, 'workspaces', workspace.id, 'creditLedger', makeId('led'));

  // On re-issue, check if publicVerifications already exists so members only update allowed keys ['isValid', 'updatedAt']
  let existingPublicVerify = false;
  if (!isFirstIssue) {
    try {
      const pvSnap = await getDoc(publicVerifyRef);
      existingPublicVerify = pvSnap.exists();
    } catch {
      existingPublicVerify = true;
    }
  }

  const batch = writeBatch(db);

  if (isFirstIssue) {
    // 1. Decrement workspace credits by exactly 1 (validated server-side via rules).
    //    Monthly reports are spent first because they expire after 30 days; packs never expire.
    batch.update(doc(db, 'workspaces', workspace.id), {
      reportCredits: workspace.reportCredits - 1,
      ...(spendFrom === 'monthly' ? { monthlyCredits: (workspace.monthlyCredits || 0) - 1 } : {}),
      updatedAt: serverTimestamp(),
    });
    // 2. Create public client report + minimal PII-free public verification certificate
    batch.set(publicRef, publicDocPayload);
    batch.set(publicVerifyRef, publicVerificationPayload);
    // 3. Mark report published, synchronize exact locked fields for getAfter equality checks, & lock creditConsumed = true permanently
    batch.update(reportRef, {
      ...normalizedLocked,
      status: 'published',
      verifyCode,
      creditConsumed: true,
      revisionNumber: 1,
      firstIssuedAt,
      lastReissuedAt: nowIso,
      engineerSnapshot,
      defectCount: defects.length,
      criticalCount,
      resolvedCount,
      groupingMode: report.groupingMode || 'room',
      inspectedCleanRooms: report.inspectedCleanRooms || [],
      updatedAt: serverTimestamp(),
    });
    // 4. Record -1 in immutable ledger
    batch.set(ledgerRef, {
      workspaceId: workspace.id,
      reportId: report.id,
      type: 'initial_publish',
      delta: -1,
      description: `أول إصدار للتقرير: ${report.title.slice(0, 80)} (${verifyCode})`,
      actorUid: profile.uid,
      createdAt: serverTimestamp(),
    });
  } else {
    // FREE RE-ISSUE: workspace.reportCredits is NOT touched & locked client/property fields are NOT modified!
    batch.update(
      publicRef,
      cleanPayload({
        followUpDate: report.followUpDate || '',
        groupingMode: report.groupingMode || 'room',
        inspectedCleanRooms: report.inspectedCleanRooms || [],
        summaryNote: report.summaryNote || '',
        followUpVisits: report.followUpVisits || [],
        revisionNumber: nextRevision,
        lastReissuedAt: nowIso,
        engineerName: engineerSnapshot.fullName,
        engineerSceNumber: engineerSnapshot.sceNumber,
        engineerPhone: engineerSnapshot.phone,
        engineerSpecialty: engineerSnapshot.specialty,
        officeName: engineerSnapshot.officeName,
        // Subscribers: refresh the company logo; otherwise keep whatever the report was issued with
        ...(creditStatus.isSubscriber
          ? { companyLogoDataUrl: workspace.companyLogoDataUrl || '', companyName: workspace.companyName || '' }
          : {}),
        defectCount: defects.length,
        criticalCount,
        resolvedCount,
        isValid: true,
        updatedAt: serverTimestamp(),
      })
    );
    if (existingPublicVerify) {
      batch.update(publicVerifyRef, {
        isValid: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(publicVerifyRef, publicVerificationPayload);
    }
    batch.update(reportRef, {
      status: 'published',
      revisionNumber: nextRevision,
      lastReissuedAt: nowIso,
      engineerSnapshot,
      defectCount: defects.length,
      criticalCount,
      resolvedCount,
      groupingMode: report.groupingMode || 'room',
      inspectedCleanRooms: report.inspectedCleanRooms || [],
      updatedAt: serverTimestamp(),
    });
    batch.set(ledgerRef, {
      workspaceId: workspace.id,
      reportId: report.id,
      type: 'reissue_free',
      delta: 0,
      description: `إعادة إصدار مجانية (الإصدار ${nextRevision}): ${report.title.slice(0, 80)}`,
      actorUid: profile.uid,
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspace.id}/reports/${report.id}`);
  }

  // Sync public defects & independent compressed media docs for client portal viewing (chunked safely < 500 ops/batch)
  try {
    const existingPubDefects = await getDocs(collection(db, 'publicReports', verifyCode, 'defects'));
    const currentIds = new Set(defects.map((d) => d.id));
    const ops: Array<(b: ReturnType<typeof writeBatch>) => void> = [];

    for (const oldDoc of existingPubDefects.docs) {
      if (!currentIds.has(oldDoc.id)) {
        ops.push((b) => b.delete(oldDoc.ref));
      }
    }

    for (const d of defects) {
      const pubDefRef = doc(db, 'publicReports', verifyCode, 'defects', d.id);
      const allPhotos = getDefectPhotos(d).slice(0, MAX_DEFECT_PHOTOS);
      const normalizedSec = getDefectSection(d);
      const normalizedAct = getDefectActionType(d);
      const normalizedFind = getDefectFindingType(d);
      const payload = cleanPayload({
        reportId: d.reportId,
        workspaceId: d.workspaceId,
        floor: d.floor,
        room: d.room,
        component: d.component || '',
        category: normalizedSec,
        section: normalizedSec,
        actionType: normalizedAct,
        findingType: normalizedFind,
        title: d.title,
        description: d.description || '',
        sbcCode: d.sbcCode || '',
        severity: actionTypeToLegacySeverity(normalizedAct),
        recommendation: d.recommendation || '',
        resolutionStatus: d.resolutionStatus,
        reviewComment: '',
        photoId: d.photoId || allPhotos[0]?.id || '',
        photoUrl: d.photoUrl || allPhotos[0]?.url || '',
        photoStoragePath: d.photoStoragePath || allPhotos[0]?.storagePath || '',
        photoSyncState: d.photoSyncState || allPhotos[0]?.syncState || 'synced',
        photos: allPhotos,
        afterPhotoId: d.afterPhotoId || '',
        afterPhotoUrl: d.afterPhotoUrl || '',
        afterPhotoStoragePath: d.afterPhotoStoragePath || '',
        afterPhotoSyncState: d.afterPhotoSyncState || 'synced',
        annotations: d.annotations || [],
        orderIndex: d.orderIndex,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      ops.push((b) => b.set(pubDefRef, payload));
    }

    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const syncBatch = writeBatch(db);
      for (const applyOp of ops.slice(i, i + CHUNK_SIZE)) {
        applyOp(syncBatch);
      }
      await syncBatch.commit();
    }

    // Mirror independent media docs (`media://` or `local://`) for ALL defect photos (up to 40) + afterPhoto
    for (const d of defects) {
      const multiSlots = getDefectPhotos(d)
        .slice(0, MAX_DEFECT_PHOTOS)
        .map((p) => ({ id: p.id, url: p.url }));
      const idsToMirror = [
        ...multiSlots,
        { id: d.afterPhotoId, url: d.afterPhotoUrl },
        ...(report.followUpVisits || []).map((v) => {
          const rec = v.records?.[d.id];
          return { id: rec?.afterPhotoId, url: rec?.afterPhotoUrl };
        }),
      ];
      for (const slot of idsToMirror) {
        if (!slot.id) continue;
        if (slot.url && (slot.url.startsWith('http://') || slot.url.startsWith('https://') || slot.url.startsWith('/src/'))) {
          continue;
        }
        let dataUrl: string | undefined;
        let fileName = `${slot.id}.webp`;
        const local = await getLocalPhoto(slot.id);
        // Photos in R2 are served to the client through the report code (/m/pub/<code>/<id>),
        // so they need no Firestore copy; only photos still kept in Firestore are mirrored.
        try {
          if (local?.dataUrl) {
            const up = await uploadMediaToCloud(
              workspace.id,
              report.id,
              slot.id,
              dataUrlToBlob(local.dataUrl),
              local.fileName || fileName
            );
            if (up === 'ok') continue;
          } else if ((await cloudMediaExists(workspace.id, report.id, slot.id)) === true) {
            continue;
          }
        } catch (cloudErr) {
          console.warn('R2 publish check failed, mirroring through Firestore:', cloudErr);
        }
        if (local?.dataUrl) {
          dataUrl = local.dataUrl;
          fileName = local.fileName;
        } else {
          const privMedia = await getDoc(
            doc(db, 'workspaces', workspace.id, 'reports', report.id, 'media', slot.id)
          );
          if (privMedia.exists()) {
            const md = privMedia.data() as { dataUrl?: string; fileName?: string };
            dataUrl = md.dataUrl;
            fileName = md.fileName || fileName;
          }
        }
        if (dataUrl) {
          await setDoc(doc(db, 'publicReports', verifyCode, 'media', slot.id), {
            workspaceId: workspace.id,
            reportId: report.id,
            dataUrl,
            fileName: fileName.slice(0, 160),
            createdAt: serverTimestamp(),
          });
        }
      }
    }
  } catch (syncErr) {
    console.warn('Public defects/media mirror warning:', syncErr);
  }

  return {
    verifyCode,
    revisionNumber: nextRevision,
    creditDeducted: isFirstIssue ? 1 : 0,
  };
}

// ==================== CLIENTS & CUSTOM PHRASEBOOK ====================

export async function saveClientRecord(
  workspaceId: string,
  data: Omit<ClientRecord, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const clientId = existingId || makeId('cli');
  const refDoc = doc(db, 'workspaces', workspaceId, 'clients', clientId);
  const clientPath = `workspaces/${workspaceId}/clients/${clientId}`;
  try {
    if (existingId) {
      await runOptimisticWrite(
        updateDoc(refDoc, cleanPayload({ ...data, updatedAt: serverTimestamp() })),
        OperationType.UPDATE,
        clientPath
      );
    } else {
      await runOptimisticWrite(
        setDoc(
          refDoc,
          cleanPayload({
            ...data,
            workspaceId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        ),
        OperationType.CREATE,
        clientPath
      );
    }
    return clientId;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, clientPath);
  }
}

export async function deleteClientRecord(workspaceId: string, clientId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'clients', clientId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `workspaces/${workspaceId}/clients/${clientId}`);
  }
}

export async function addCustomPhrasebookTemplate(
  workspaceId: string,
  template: {
    component?: string;
    category?: InspectionCategoryId;
    section?: SectionName;
    actionType?: ActionType;
    findingType?: FindingType;
    title: string;
    description: string;
    sbcCode?: string;
    severity?: 'critical' | 'medium' | 'note';
    recommendation: string;
    isCustom?: boolean;
  }
): Promise<string> {
  const id = makeId('phr');
  const section = normalizeSection(template.section || template.category);
  const actionType = normalizeActionType(template.actionType, template.severity);
  const findingType = normalizeFindingType(template.findingType);
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'phrasebook', id), {
      workspaceId,
      component: (template.component || '').trim().slice(0, 80),
      category: section,
      section,
      actionType,
      findingType,
      title: template.title.trim().slice(0, 180),
      description: template.description.trim().slice(0, 1500),
      sbcCode: (template.sbcCode || '').trim().slice(0, 60),
      severity: actionTypeToLegacySeverity(actionType),
      recommendation: template.recommendation.trim().slice(0, 1500),
      ...(template.isCustom ? { isCustom: true } : {}),
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${workspaceId}/phrasebook/${id}`);
  }
}

export async function updateCustomPhrasebookTemplate(
  workspaceId: string,
  templateId: string,
  updates: {
    component?: string;
    section?: SectionName;
    actionType?: ActionType;
    findingType?: FindingType;
    title?: string;
    description?: string;
    sbcCode?: string;
    recommendation?: string;
    isCustom?: boolean;
  }
): Promise<void> {
  const payload: Record<string, unknown> = { workspaceId };
  if (updates.component !== undefined) payload.component = updates.component.trim().slice(0, 80);
  if (updates.section !== undefined) {
    const sec = normalizeSection(updates.section);
    payload.section = sec;
    payload.category = sec;
  }
  if (updates.actionType !== undefined) {
    const act = normalizeActionType(updates.actionType);
    payload.actionType = act;
    payload.severity = actionTypeToLegacySeverity(act);
  }
  if (updates.findingType !== undefined) {
    payload.findingType = normalizeFindingType(updates.findingType);
  }
  if (updates.title !== undefined) payload.title = updates.title.trim().slice(0, 180);
  if (updates.description !== undefined) payload.description = updates.description.trim().slice(0, 1500);
  if (updates.sbcCode !== undefined) payload.sbcCode = updates.sbcCode.trim().slice(0, 60);
  if (updates.recommendation !== undefined) {
    payload.recommendation = updates.recommendation.trim().slice(0, 1500);
  }
  if (updates.isCustom !== undefined) payload.isCustom = updates.isCustom;

  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'phrasebook', templateId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspaceId}/phrasebook/${templateId}`);
  }
}

export async function deleteCustomPhrasebookTemplate(workspaceId: string, templateId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'phrasebook', templateId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `workspaces/${workspaceId}/phrasebook/${templateId}`);
  }
}

// ==================== BILLING & BANK TRANSFER REQUESTS ====================

export async function submitBankTransferRequest(params: {
  workspace: Workspace;
  profile: UserProfile;
  plan: SubscriptionPlan;
  appliedOffer: PromoOffer | null;
  transferReference: string;
  senderBank: string;
  senderName: string;
  receiptNote: string;
}): Promise<string> {
  const reqId = makeId('pay');
  const basePrice = params.plan.priceSar;
  let discountSar = 0;
  let bonusCredits = 0;
  if (params.appliedOffer) {
    if (params.appliedOffer.discountType === 'percent') {
      discountSar = Math.round((basePrice * params.appliedOffer.value) / 100);
    } else if (params.appliedOffer.discountType === 'fixed') {
      discountSar = Math.min(basePrice, params.appliedOffer.value);
    } else if (params.appliedOffer.discountType === 'bonus_credits') {
      bonusCredits = Math.round(params.appliedOffer.value);
    }
  }
  const finalPriceSar = Math.max(0, basePrice - discountSar);

  try {
    await setDoc(doc(db, 'paymentRequests', reqId), {
      workspaceId: params.workspace.id,
      workspaceName: params.workspace.name,
      userId: params.profile.uid,
      userName: params.profile.fullName,
      planId: params.plan.id,
      planName: params.plan.name,
      creditsToAdd: params.plan.creditsIncluded + bonusCredits,
      maxMembersToSet: Math.max(params.workspace.maxMembers, params.plan.maxMembers),
      basePriceSar: basePrice,
      discountSar,
      finalPriceSar,
      offerCode: params.appliedOffer?.code || '',
      method: 'bank_transfer',
      transferReference: params.transferReference.trim().slice(0, 120),
      senderBank: params.senderBank.trim().slice(0, 80),
      senderName: params.senderName.trim().slice(0, 120),
      receiptNote: params.receiptNote.trim().slice(0, 500),
      status: 'pending',
      adminNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return reqId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `paymentRequests/${reqId}`);
  }
}

// ==================== PLATFORM OWNER ADMIN ACTIONS (SERVER-PROTECTED BY RULES) ====================

export async function ensurePlatformDefaultsSeeded(): Promise<void> {
  const gateRef = doc(db, 'platformSettings', 'adminGate');
  const gateSnap = await getDoc(gateRef);
  if (!gateSnap.exists()) {
    await setDoc(gateRef, {
      active: true,
      updatedAt: serverTimestamp(),
    });
  }
  const settingsRef = doc(db, 'platformSettings', 'billing');
  const settingsSnap = await getDoc(settingsRef);
  if (!settingsSnap.exists()) {
    await setDoc(settingsRef, {
      ...DEFAULT_BILLING_SETTINGS,
      updatedAt: serverTimestamp(),
    });
  }
  const plansSnap = await getDocs(query(collection(db, 'plans'), limit(5)));
  if (plansSnap.empty) {
    const batch = writeBatch(db);
    for (const p of DEFAULT_PLANS_SEED) {
      batch.set(doc(db, 'plans', p.id), {
        name: p.name,
        audience: p.audience || '',
        priceSar: p.priceSar,
        billingPeriod: p.billingPeriod,
        creditsIncluded: p.creditsIncluded,
        maxMembers: p.maxMembers,
        features: p.features || [],
        active: p.active,
        sortOrder: p.sortOrder,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }
}

export interface AuthoritativePaymentResolution {
  planName: string;
  authoritativeCredits: number;
  authoritativeMaxMembers: number;
  expectedFinalPriceSar: number;
  creditsMismatch: boolean;
  priceMismatch: boolean;
  planFound: boolean;
  offerNote?: string;
}

/**
 * Resolves a payment request authoritatively against live Firestore `plans` and `offers` collections
 * so admin approval NEVER blindly trusts `creditsToAdd` or `finalPriceSar` submitted by the client.
 */
export function computeAuthoritativePaymentFromCatalog(
  request: PaymentRequest,
  plan: SubscriptionPlan | undefined,
  offer: PromoOffer | undefined
): AuthoritativePaymentResolution {
  if (!plan) {
    return {
      planName: request.planName,
      authoritativeCredits: 0,
      authoritativeMaxMembers: 1,
      expectedFinalPriceSar: request.finalPriceSar,
      creditsMismatch: true,
      priceMismatch: false,
      planFound: false,
      offerNote: 'الباقة غير موجودة في قاعدة البيانات',
    };
  }

  let discountSar = 0;
  let bonusCredits = 0;
  let offerNote = '';

  if (request.offerCode && request.offerCode.trim()) {
    const isExpired = offer?.expiresAt ? offer.expiresAt < new Date().toISOString().slice(0, 10) : false;
    const isExhausted = offer ? offer.usedCount >= offer.maxUses : false;
    if (offer && offer.active && !isExpired && !isExhausted) {
      if (offer.discountType === 'percent') {
        discountSar = Math.round((plan.priceSar * offer.value) / 100);
        offerNote = `كود خصم ${offer.code} (-${offer.value}%)`;
      } else if (offer.discountType === 'fixed') {
        discountSar = Math.min(plan.priceSar, offer.value);
        offerNote = `كود خصم ${offer.code} (-${discountSar} ر.س)`;
      } else if (offer.discountType === 'bonus_credits') {
        bonusCredits = Math.max(0, Math.round(offer.value));
        offerNote = `كود رصيد إضافي ${offer.code} (+${bonusCredits} رصيد)`;
      }
    } else {
      offerNote = `كود العرض (${request.offerCode}) غير فعّال أو منتهٍ — تم احتساب الباقة بدون مكافأة`;
    }
  }

  const authoritativeCredits = Math.max(1, Math.round(plan.creditsIncluded) + bonusCredits);
  const expectedFinalPriceSar = Math.max(0, plan.priceSar - discountSar);

  return {
    planName: plan.name,
    authoritativeCredits,
    authoritativeMaxMembers: Math.max(1, Math.round(plan.maxMembers || 1)),
    expectedFinalPriceSar,
    creditsMismatch: authoritativeCredits !== request.creditsToAdd,
    priceMismatch: expectedFinalPriceSar !== request.finalPriceSar,
    planFound: true,
    offerNote: offerNote || undefined,
  };
}

export async function adminApproveBankTransfer(
  request: PaymentRequest,
  adminUid: string,
  adminNote: string
): Promise<{ grantedCredits: number; requestedCredits: number; mismatch: boolean; planName: string }> {
  const wsRef = doc(db, 'workspaces', request.workspaceId);
  const [wsSnap, planSnap] = await Promise.all([
    getDoc(wsRef),
    getDoc(doc(db, 'plans', request.planId)),
  ]);
  if (!wsSnap.exists()) throw new Error('مساحة العمل غير موجودة.');
  if (!planSnap.exists()) {
    throw new Error(`الباقة (${request.planId}) غير موجودة في قاعدة البيانات. لا يمكن اعتماد الطلب تلقائياً.`);
  }

  const ws = wsSnap.data() as Workspace;
  const plan = { id: planSnap.id, ...(planSnap.data() as Omit<SubscriptionPlan, 'id'>) };

  let matchedOffer: PromoOffer | undefined;
  const cleanCode = (request.offerCode || '').trim().toUpperCase();
  if (cleanCode) {
    const offerSnap = await getDocs(query(collection(db, 'offers'), where('code', '==', cleanCode), limit(1)));
    if (!offerSnap.empty) {
      const oDoc = offerSnap.docs[0];
      matchedOffer = { id: oDoc.id, ...(oDoc.data() as Omit<PromoOffer, 'id'>) };
    }
  }

  const resolved = computeAuthoritativePaymentFromCatalog(request, plan, matchedOffer);
  const grantedCredits = resolved.authoritativeCredits;
  const mismatch = resolved.creditsMismatch || resolved.priceMismatch;

  // Monthly plan: its reports are valid for 30 days. Renewing before the end extends the period
  // and keeps the remaining monthly reports; after the end the unused ones are dropped.
  // Packs: reports never expire and don't touch the monthly period.
  const now = Date.now();
  const status = getSubscriptionStatus(ws, [plan], now);
  const isMonthly = plan.billingPeriod === 'monthly';
  const expiredDrop = status.expiredMonthlyCredits;
  const baseTotal = Math.max(0, (ws.reportCredits || 0) - expiredDrop);
  const baseMonthly = status.monthlyCredits;

  const wsUpdate: Record<string, unknown> = {
    reportCredits: baseTotal + grantedCredits,
    maxMembers: Math.max(ws.maxMembers || 1, resolved.authoritativeMaxMembers),
    updatedAt: serverTimestamp(),
  };
  if (isMonthly) {
    const periodStart = status.isSubscriber && ws.monthlyCreditsExpireAt ? status.expiresAtMs : now;
    const periodEnd = periodStart + SUBSCRIPTION_DAYS * 24 * 60 * 60 * 1000;
    wsUpdate.planId = plan.id;
    wsUpdate.planName = plan.name;
    wsUpdate.monthlyCredits = baseMonthly + grantedCredits;
    wsUpdate.monthlyCreditsExpireAt = Timestamp.fromMillis(periodEnd);
    wsUpdate.subscriptionExpiresAt = new Date(periodEnd).toISOString().slice(0, 10);
  } else {
    wsUpdate.monthlyCredits = baseMonthly;
    if (!status.isSubscriber) {
      wsUpdate.planId = plan.id;
      wsUpdate.planName = plan.name;
    }
  }

  const finalAdminNote = mismatch
    ? `${adminNote.trim() ? `${adminNote.trim()} | ` : ''}تم الاعتماد بالرصيد المعتمد من الباقة (${grantedCredits} بدلاً من ${request.creditsToAdd} في الطلب)`.slice(0, 500)
    : adminNote.trim().slice(0, 500);

  const batch = writeBatch(db);
  batch.update(doc(db, 'paymentRequests', request.id), {
    status: 'approved',
    adminNote: finalAdminNote,
    updatedAt: serverTimestamp(),
  });
  batch.update(wsRef, wsUpdate);
  if (expiredDrop > 0) {
    batch.set(doc(db, 'workspaces', request.workspaceId, 'creditLedger', makeId('led')), {
      workspaceId: request.workspaceId,
      reportId: '',
      type: 'monthly_expired',
      delta: -expiredDrop,
      description: `انتهت صلاحية ${expiredDrop} تقرير من الباقة الشهرية السابقة (30 يوم)`,
      actorUid: adminUid,
      createdAt: serverTimestamp(),
    });
  }
  batch.set(doc(db, 'workspaces', request.workspaceId, 'creditLedger', makeId('led')), {
    workspaceId: request.workspaceId,
    reportId: '',
    type: 'purchase_approved',
    delta: grantedCredits,
    description: `تأكيد حوالة بنكية (${plan.name}${cleanCode && matchedOffer ? ` + ${cleanCode}` : ''}) — مرجع ${request.transferReference}${isMonthly ? ' · صالحة 30 يوم' : ' · لا تنتهي'}`,
    actorUid: adminUid,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return {
      grantedCredits,
      requestedCredits: request.creditsToAdd,
      mismatch,
      planName: plan.name,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `paymentRequests/${request.id}`);
  }
}

export async function adminRejectBankTransfer(requestId: string, adminNote: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'paymentRequests', requestId), {
      status: 'rejected',
      adminNote: adminNote.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paymentRequests/${requestId}`);
  }
}

export async function adminSavePlan(plan: Omit<SubscriptionPlan, 'updatedAt'>): Promise<void> {
  const id = plan.id || makeId('plan');
  try {
    await setDoc(doc(db, 'plans', id), {
      name: plan.name.trim().slice(0, 100),
      audience: (plan.audience || '').trim().slice(0, 120),
      priceSar: Number(plan.priceSar) || 0,
      billingPeriod: plan.billingPeriod,
      creditsIncluded: Math.max(1, Math.round(Number(plan.creditsIncluded) || 1)),
      maxMembers: Math.max(1, Math.round(Number(plan.maxMembers) || 1)),
      features: (plan.features || []).slice(0, 12),
      active: plan.active,
      sortOrder: Number(plan.sortOrder) || 1,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `plans/${id}`);
  }
}

export async function adminDeletePlan(planId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'plans', planId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `plans/${planId}`);
  }
}

export async function adminSaveOffer(offer: Omit<PromoOffer, 'updatedAt'>): Promise<void> {
  const id = offer.id || makeId('off');
  try {
    const planIds = Array.isArray(offer.planIds)
      ? Array.from(new Set(offer.planIds.map((p) => String(p).trim()).filter(Boolean)))
      : [];
    await setDoc(doc(db, 'offers', id), {
      code: offer.code.trim().toUpperCase().slice(0, 40),
      title: offer.title.trim().slice(0, 120),
      discountType: offer.discountType,
      value: Number(offer.value) || 1,
      maxUses: Math.max(1, Math.round(Number(offer.maxUses) || 100)),
      usedCount: Math.max(0, Math.round(Number(offer.usedCount) || 0)),
      expiresAt: offer.expiresAt || '',
      planIds,
      active: offer.active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `offers/${id}`);
  }
}

export async function adminDeleteOffer(offerId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'offers', offerId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `offers/${offerId}`);
  }
}

export async function adminSaveBillingSettings(settings: Omit<PlatformBillingSettings, 'updatedAt'>): Promise<void> {
  try {
    await setDoc(doc(db, 'platformSettings', 'billing'), {
      bankName: settings.bankName.trim().slice(0, 100),
      accountHolder: settings.accountHolder.trim().slice(0, 120),
      iban: settings.iban.trim().slice(0, 50),
      accountNumber: (settings.accountNumber || '').trim().slice(0, 50),
      transferInstructions: (settings.transferInstructions || '').trim().slice(0, 600),
      onlineGatewayEnabled: Boolean(settings.onlineGatewayEnabled),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'platformSettings/billing');
  }
}

export async function adminSaveNotesLibrary(
  library: NotesLibraryData,
  adminUid: string
): Promise<void> {
  try {
    await setDoc(doc(db, 'platformSettings', 'notes_library'), {
      about: (library.about || DEFAULT_NOTES_LIBRARY_V5.about).slice(0, 400),
      version: (library.version || 'v5').slice(0, 60),
      spaceTypes: library.spaceTypes.slice(0, 20),
      components: library.components.slice(0, 150),
      updatedBy: adminUid.slice(0, 128),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'platformSettings/notes_library');
  }
}

export async function adminResetNotesLibrary(adminUid: string): Promise<void> {
  await adminSaveNotesLibrary(DEFAULT_NOTES_LIBRARY_V5, adminUid);
}

export async function adminUpdateEngineerIdentity(
  targetUid: string,
  updates: { fullName: string; sceNumber: string; phone: string },
  changeRequestId?: string,
  adminNote?: string
): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', targetUid), {
    fullName: updates.fullName.trim().slice(0, 120),
    sceNumber: updates.sceNumber.trim().slice(0, 40),
    phone: updates.phone.trim().slice(0, 30),
    identityLocked: true,
    updatedAt: serverTimestamp(),
  });
  if (changeRequestId) {
    batch.update(doc(db, 'profileChangeRequests', changeRequestId), {
      status: 'approved',
      adminNote: (adminNote || 'تم تحديث الهوية المهنية واعتمادها').slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${targetUid}`);
  }
}

export async function adminRejectIdentityChangeRequest(requestId: string, adminNote: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'profileChangeRequests', requestId), {
      status: 'rejected',
      adminNote: adminNote.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `profileChangeRequests/${requestId}`);
  }
}

export async function adminAdjustWorkspaceCredits(
  workspace: Workspace,
  delta: number,
  reason: string,
  adminUid: string
): Promise<void> {
  const nextCredits = Math.max(0, (workspace.reportCredits || 0) + delta);
  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspace.id), {
    reportCredits: nextCredits,
    // Admin adjustments are pack credits (never expire); monthly stays a part of the total
    ...(workspace.monthlyCredits ? { monthlyCredits: Math.min(workspace.monthlyCredits, nextCredits) } : {}),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspace.id, 'creditLedger', makeId('led')), {
    workspaceId: workspace.id,
    reportId: '',
    type: 'admin_adjustment',
    delta,
    description: reason.trim().slice(0, 240) || 'تعديل رصيد إداري من مالك المنصة',
    actorUid: adminUid,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspace.id}`);
  }
}

/** Admin: start (or extend) a monthly subscription by hand, e.g. a free month or a test account. */
export async function adminGrantMonthlySubscription(
  workspace: Workspace,
  days: number,
  monthlyCreditsToAdd: number,
  adminUid: string
): Promise<void> {
  const now = Date.now();
  const status = getSubscriptionStatus(workspace, [], now);
  const expiredDrop = status.expiredMonthlyCredits;
  const add = Math.max(0, Math.round(monthlyCreditsToAdd));
  const periodStart = status.isSubscriber && workspace.monthlyCreditsExpireAt ? status.expiresAtMs : now;
  const periodEnd = periodStart + Math.max(1, Math.round(days)) * 24 * 60 * 60 * 1000;
  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspace.id), {
    reportCredits: Math.max(0, (workspace.reportCredits || 0) - expiredDrop) + add,
    monthlyCredits: status.monthlyCredits + add,
    monthlyCreditsExpireAt: Timestamp.fromMillis(periodEnd),
    subscriptionExpiresAt: new Date(periodEnd).toISOString().slice(0, 10),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspace.id, 'creditLedger', makeId('led')), {
    workspaceId: workspace.id,
    reportId: '',
    type: 'admin_adjustment',
    delta: add - expiredDrop,
    description: `اشتراك شهري من الإدارة حتى ${new Date(periodEnd).toISOString().slice(0, 10)}${add ? ` (+${add} تقرير شهري)` : ''}`,
    actorUid: adminUid,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspace.id}`);
  }
}

/** Admin: end the monthly subscription now (its unused monthly reports expire). */
export async function adminEndMonthlySubscription(workspace: Workspace, adminUid: string): Promise<void> {
  const monthly = Math.min(workspace.reportCredits || 0, workspace.monthlyCredits || 0);
  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspace.id), {
    reportCredits: Math.max(0, (workspace.reportCredits || 0) - monthly),
    monthlyCredits: 0,
    monthlyCreditsExpireAt: Timestamp.fromMillis(Date.now() - 1000),
    subscriptionExpiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspace.id, 'creditLedger', makeId('led')), {
    workspaceId: workspace.id,
    reportId: '',
    type: 'monthly_expired',
    delta: -monthly,
    description: 'إنهاء الاشتراك الشهري من الإدارة',
    actorUid: adminUid,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspace.id}`);
  }
}

// ==================== COMPANY BRANDING + TEAM (subscribers) ====================

/** Owner: company logo + name shown on the report cover while subscribed. */
export async function saveWorkspaceBranding(
  workspaceId: string,
  branding: { companyLogoDataUrl?: string; companyName?: string }
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (branding.companyLogoDataUrl !== undefined) payload.companyLogoDataUrl = branding.companyLogoDataUrl.slice(0, 300000);
  if (branding.companyName !== undefined) payload.companyName = branding.companyName.trim().slice(0, 80);
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspaceId}`);
  }
}

export interface WorkspaceMemberInfo {
  uid: string;
  role: WorkspaceRole;
  fullName?: string;
  email?: string;
}

/** Owner: invite an inspector by email. They join from their own account («دعوات الفريق»). */
export async function inviteWorkspaceMember(workspace: Workspace, email: string): Promise<void> {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error('اكتب إيميل صحيح.');
  if ((workspace.invitedEmails || []).includes(clean)) throw new Error('هذا الإيميل مدعو من قبل.');
  try {
    await updateDoc(doc(db, 'workspaces', workspace.id), {
      invitedEmails: arrayUnion(clean),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspace.id}`);
  }
}

export async function cancelWorkspaceInvite(workspaceId: string, email: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      invitedEmails: arrayRemove(email),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspaceId}`);
  }
}

export async function removeWorkspaceMember(workspace: Workspace, memberUid: string): Promise<void> {
  if (memberUid === workspace.ownerId) throw new Error('ما تقدر تحذف صاحب الحساب.');
  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspace.id), {
    memberIds: arrayRemove(memberUid),
    [`memberRoles.${memberUid}`]: deleteField(),
    updatedAt: serverTimestamp(),
  });
  batch.delete(doc(db, 'workspaces', workspace.id, 'members', memberUid));
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspace.id}`);
  }
}

/** Invitee: join the team workspace and make it the active one. */
export async function acceptWorkspaceInvite(workspace: Workspace, profile: UserProfile, email: string): Promise<void> {
  const clean = email.trim().toLowerCase();
  if ((workspace.memberIds || []).length >= (workspace.maxMembers || 1)) {
    throw new Error('الفريق مكتمل. اطلب من صاحب الحساب يرفع عدد الفاحصين في اشتراكه.');
  }
  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspace.id), {
    memberIds: arrayUnion(profile.uid),
    [`memberRoles.${profile.uid}`]: 'inspector',
    invitedEmails: arrayRemove(clean),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspace.id, 'members', profile.uid), {
    uid: profile.uid,
    role: 'inspector',
    fullName: profile.fullName,
    email: clean,
    joinedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'users', profile.uid), {
    activeWorkspaceId: workspace.id,
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspace.id}`);
  }
}

export async function setActiveWorkspace(uid: string, workspaceId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), { activeWorkspaceId: workspaceId, updatedAt: serverTimestamp() });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function adminFetchWorkspaceReports(workspaceId: string): Promise<InspectionReport[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'workspaces', workspaceId, 'reports'), orderBy('updatedAt', 'desc'), limit(100))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InspectionReport, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/reports`);
  }
}

/**
 * Platform Owner exclusive override to update locked client & property fields on an already-issued report.
 * Updates both the private report doc and the mirrored publicReports/{verifyCode} doc atomically.
 */
export async function adminUpdateLockedReportDetails(
  workspaceId: string,
  reportId: string,
  verifyCode: string | undefined,
  updates: {
    title: string;
    propertyType: string;
    city: string;
    district: string;
    deedNumber: string;
    buildingAgeYears: number;
    areaSqm: number;
    clientName: string;
    clientPhone: string;
    inspectionDate: string;
  }
): Promise<void> {
  const reportPatch = {
    title: updates.title.trim().slice(0, 180),
    propertyType: updates.propertyType.trim().slice(0, 60),
    city: updates.city.trim().slice(0, 60),
    district: updates.district.trim().slice(0, 80),
    deedNumber: updates.deedNumber.trim().slice(0, 60),
    buildingAgeYears: Math.max(0, Number(updates.buildingAgeYears) || 0),
    areaSqm: Math.max(0, Number(updates.areaSqm) || 0),
    clientName: updates.clientName.trim().slice(0, 120),
    clientPhone: updates.clientPhone.trim().slice(0, 30),
    inspectionDate: updates.inspectionDate.trim().slice(0, 40),
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspaceId, 'reports', reportId), reportPatch);

  if (verifyCode && verifyCode.trim().length >= 6) {
    const pubRef = doc(db, 'publicReports', verifyCode.trim());
    const pubSnap = await getDoc(pubRef);
    if (pubSnap.exists()) {
      batch.update(pubRef, {
        title: reportPatch.title,
        propertyType: reportPatch.propertyType,
        city: reportPatch.city,
        district: reportPatch.district,
        deedNumber: reportPatch.deedNumber,
        buildingAgeYears: reportPatch.buildingAgeYears,
        areaSqm: reportPatch.areaSqm,
        clientName: reportPatch.clientName,
        inspectionDate: reportPatch.inspectionDate,
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspaceId}/reports/${reportId}`);
  }
}

// ==================== PUBLIC PORTAL & VERIFICATION LOOKUP ====================

/**
 * Minimal public verification lookup returning ONLY validity, engineer name, and issue date.
 * Never exposes client name, deed number, property details, phone, or report defects.
 */
export async function fetchPublicVerificationByCode(verifyCode: string): Promise<PublicVerification | null> {
  const cleanCode = verifyCode.trim().toUpperCase();
  if (!cleanCode) return null;
  try {
    const vSnap = await getDoc(doc(db, 'publicVerifications', cleanCode));
    if (vSnap.exists()) {
      const data = vSnap.data() as PublicVerification;
      return {
        verifyCode: data.verifyCode,
        workspaceId: data.workspaceId,
        reportId: data.reportId,
        engineerName: data.engineerName,
        firstIssuedAt: data.firstIssuedAt,
        isValid: Boolean(data.isValid),
      };
    }
    // Backward-compatible fallback for legacy reports issued before publicVerifications existed (strictly stripped!)
    const rSnap = await getDoc(doc(db, 'publicReports', cleanCode));
    if (!rSnap.exists()) return null;
    const legacy = rSnap.data() as PublicReport;
    return {
      verifyCode: legacy.verifyCode,
      workspaceId: legacy.workspaceId,
      reportId: legacy.reportId,
      engineerName: legacy.engineerName,
      firstIssuedAt: legacy.firstIssuedAt || '',
      isValid: Boolean(legacy.isValid),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `publicVerifications/${cleanCode}`);
  }
}

export async function fetchPublicReportByCode(
  verifyCode: string
): Promise<{ report: PublicReport; defects: DefectItem[] } | null> {
  const cleanCode = verifyCode.trim().toUpperCase();
  if (!cleanCode) return null;
  try {
    const snap = await getDoc(doc(db, 'publicReports', cleanCode));
    if (!snap.exists()) return null;
    const report = snap.data() as PublicReport;

    // Paginate through ALL public defects in batches of 200 (no 150 cap, index-free single orderBy)
    const defectsCol = collection(db, 'publicReports', cleanCode, 'defects');
    const defects: DefectItem[] = [];
    let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
    const PAGE_SIZE = 200;

    while (true) {
      const pageQuery: Query<DocumentData> = lastDoc
        ? query(defectsCol, orderBy('orderIndex', 'asc'), startAfter(lastDoc), limit(PAGE_SIZE))
        : query(defectsCol, orderBy('orderIndex', 'asc'), limit(PAGE_SIZE));
      const defSnap: QuerySnapshot<DocumentData> = await getDocs(pageQuery);
      for (const d of defSnap.docs) {
        defects.push({ id: d.id, ...(d.data() as Omit<DefectItem, 'id'>) });
      }
      if (defSnap.size < PAGE_SIZE) break;
      lastDoc = defSnap.docs[defSnap.docs.length - 1];
    }

    return { report, defects };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `publicReports/${cleanCode}`);
  }
}

