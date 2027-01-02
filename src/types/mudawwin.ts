import { Timestamp } from '../lib/db';

export type WorkspaceRole = 'owner' | 'inspector' | 'reviewer';
export type WorkspaceType = 'solo' | 'office';
export type ReportStatus = 'draft' | 'in_review' | 'changes_requested' | 'approved' | 'published';
export type GroupingMode = 'room' | 'category';
export type DefectSeverity = 'critical' | 'medium' | 'note';
export type ResolutionStatus = 'open' | 'resolved' | 'partial' | 'rejected';
export type PhotoSyncState = 'local' | 'uploading' | 'synced' | 'fallback_synced' | 'error';

export type SpaceType =
  | 'الموقع العام'
  | 'السطح'
  | 'الغرف الجافة'
  | 'المدخل والممرات والدرج'
  | 'دورات المياه'
  | 'المطبخ والغسيل';

export type SectionName =
  | 'إنشاء'
  | 'تشطيبات'
  | 'كهرباء'
  | 'سباكة';

export type ActionType = 'طارئ' | 'لازم' | 'تكميلي';
export type FindingType = 'عيب' | 'خلل' | 'نقص';

// Kept flexible to seamlessly read legacy 4-section & 7-axis IDs while writing canonical 4 SectionName values
export type InspectionCategoryId =
  | SectionName
  | 'الإنشاء والعزل'
  | 'معماري / تشطيبات'
  | 'الكهرباء والسلامة'
  | 'السباكة والتكييف'
  | 'structural'
  | 'envelope'
  | 'electrical'
  | 'plumbing'
  | 'hvac'
  | 'finishes'
  | 'stairs_roof';

export interface LibraryFindingItem {
  title: string;
  /** Short name shown on the picker buttons only; notes and reports always use `title`. */
  shortTitle?: string;
  section: SectionName;
  actionType: ActionType;
  findingType: FindingType;
  description: string;
  recommendation: string;
  reference?: string;
  /** Comes from the linked client project's file, not from the built-in library (never stored). */
  fromProject?: boolean;
  /** One of the engineer's own notes (never stored). */
  mine?: boolean;
  /** The engineer reworded this library note: its title in the shared library (never stored). */
  libraryTitle?: string;
  /** Field notes only (never stored): the fixture it is about, and the kinds of room it suits. */
  part?: string;
  where?: string[];
}

export interface LibraryComponentEntry {
  component: string;
  findings: LibraryFindingItem[];
}

export interface LibrarySpaceTypeEntry {
  type: SpaceType;
  components: string[];
}

export interface NotesLibraryData {
  about: string;
  version: string;
  spaceTypes: LibrarySpaceTypeEntry[];
  components: LibraryComponentEntry[];
  updatedAt?: Timestamp | null;
  updatedBy?: string;
}

export interface ReportTextDefaults {
  defaultTitle: string;
  introduction: string;
  closingNote: string;
  termsAndScope: string;
}

export type FollowUpItemStatus = 'done' | 'not_done' | 'partial';

export interface FollowUpDefectRecord {
  status: FollowUpItemStatus;
  reason?: string;
  note?: string;
  afterPhotoId?: string;
  afterPhotoUrl?: string;
  afterPhotoStoragePath?: string;
  afterPhotoSyncState?: PhotoSyncState;
  afterPhotos?: DefectPhoto[];
  reviewed?: boolean;
  updatedAt?: string;
}

export interface FollowUpVisit {
  id: string;
  visitNumber: 1 | 2 | 3;
  date: string;
  summaryNote?: string;
  records: Record<string, FollowUpDefectRecord>; // keyed by defectId
  createdAt: string;
}

/** Per-account customization switches (الإعدادات ← تخصيص). */
export interface UserCustomization {
  /** New projects are created without rooms: each floor is one space. */
  newProjectsWithoutRooms?: boolean;
  /** Show every library item/component/note in every project, not only the room's space type. */
  showAllLibraryItems?: boolean;
  /** Night (dark) theme for the office app; the phone app starts in its dark mode too. */
  nightTheme?: boolean;
  /** Voice mode: after a note is saved on the phone, a recorder pops up (record / redo / save). */
  voiceNotes?: boolean;
  /** Big buttons and larger text on the phone, easier with one hand and in the sun. */
  bigButtons?: boolean;
  /** Full coverage: before leaving, every library item in each space has a note, a sound photo, or «غير موجود». */
  fullCoverage?: boolean;
}

/** Full coverage mode: an item photographed as sound (سليم) or marked as not present. */
export interface SoundComponentMark {
  photoId?: string;
  photoUrl?: string;
  notPresent?: boolean;
  at: number;
}

/** Voice clip recorded on the phone for a note (audio lives in the report's media docs). */
export interface DefectVoiceNote {
  mediaId: string;
  mimeType: string;
  durationSec: number;
  createdAt: number;
}

/** A finding from a client project's past reports (imported from Excel in الإعدادات ← تخصيص). */
export interface ClientProjectFinding {
  title: string;
  section?: string;
  component?: string;
  description?: string;
  recommendation?: string;
  reference?: string;
  actionType?: string;
  findingType?: string;
  /** How many times it appeared in the imported file. */
  count?: number;
}

/** Client project (e.g. a developer's community) with notes seen in its earlier reports. */
export interface ClientProject {
  id: string;
  name: string;
  fileName?: string;
  findings: ClientProjectFinding[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserProfile {
  uid: string;
  email: string;
  fullName: string;
  sceNumber: string;
  phone: string;
  identityLocked: boolean;
  specialty?: string;
  officeName?: string;
  stampDataUrl?: string;
  activeWorkspaceId?: string;
  reportTextDefaults?: ReportTextDefaults;
  customization?: UserCustomization;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ProfileChangeRequest {
  id: string;
  userId: string;
  userEmail: string;
  currentFullName?: string;
  currentSceNumber?: string;
  currentPhone?: string;
  requestedFullName: string;
  requestedSceNumber: string;
  requestedPhone: string;
  reason?: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Workspace {
  id: string;
  name: string;
  type: WorkspaceType;
  ownerId: string;
  memberIds: string[];
  memberRoles: Record<string, WorkspaceRole>;
  invitedEmails?: string[];
  invitedRoles?: Record<string, WorkspaceRole>;
  planId: string;
  planName: string;
  reportCredits: number;
  maxMembers: number;
  subscriptionExpiresAt?: string;
  /** Reports from the monthly plan (part of reportCredits); they expire at monthlyCreditsExpireAt. */
  monthlyCredits?: number;
  /** End of the current 30-day period. */
  monthlyCreditsExpireAt?: Timestamp | null;
  /** «محترف» until then; the rest of the period, if any, is «انطلاقة». */
  proUntil?: Timestamp | null;
  /** Paid review visits left (they never end). */
  revisitCredits?: number;
  /** Company logo on the report cover («محترف»), small PNG/JPEG data URL. */
  companyLogoDataUrl?: string;
  /** Name shown next to the logo on the report cover. */
  companyName?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface EngineerSnapshot {
  fullName: string;
  sceNumber: string;
  phone: string;
  specialty?: string;
  officeName?: string;
}

/** Where the engineer keeps a project: open work, set aside, or finished. Separate from being issued. */
export type ReportStage = 'active' | 'draft' | 'done';

/** Left by «تعبئة المنصة», a screen removed in January 2027. Nothing reads it now; older reports still hold it. */
export interface PlatformEntryState {
  kind?: 'basic' | 'detailed';
  done?: string[]; // "basic:a1"
  moved?: Record<string, string>; // "basic:<defectId>" → item id
}

export interface InspectionReport {
  id: string;
  workspaceId: string;
  createdByUid: string;
  assignedReviewerUid?: string;
  title: string;
  propertyType?: string;
  city?: string;
  district?: string;
  deedNumber?: string;
  buildingAgeYears?: number;
  areaSqm?: number;
  clientId?: string;
  clientName?: string;
  clientPhone?: string;
  inspectionDate?: string;
  followUpDate?: string;
  status: ReportStatus;
  groupingMode: GroupingMode;
  noRooms?: boolean; // Project without rooms: each floor is one space, all library items shown
  clientProjectId?: string; // Client project (الإعدادات ← تخصيص) whose past notes are offered while recording
  clientProjectName?: string;
  dismissedMergeKeys?: string[]; // «تجاهل» on merge suggestions, kept across reloads (group key + note ids)
  soundComponents?: Record<string, SoundComponentMark>; // "floor::room::component" → sound photo / not present (full coverage mode)
  customFloors?: string[]; // Custom engineer-added floors
  customRooms?: string[]; // Stored as "floor::room"
  hiddenFloors?: string[]; // Default floors explicitly removed by engineer (when empty)
  hiddenRooms?: string[]; // Default rooms explicitly removed by engineer ("floor::room", when empty)
  floorOrder?: string[]; // Engineer's own order of floors (field «ترتيب»); the report follows it
  roomOrder?: string[]; // Engineer's own order of rooms, stored as "floor::room"
  roomSpaceTypes?: Record<string, SpaceType>; // Stored as "floor::room" -> SpaceType
  roomOptions?: Record<string, RoomOptions>; // Stored as "floor::room": what the room holds, chosen when it is added
  inspectedCleanRooms?: string[]; // Stored as "floor::room" for rooms inspected with no defects
  summaryNote?: string;
  reviewerNote?: string;
  verifyCode?: string;
  creditConsumed: boolean;
  revisionNumber: number;
  firstIssuedAt?: string;
  lastReissuedAt?: string;
  defectCount?: number;
  criticalCount?: number;
  resolvedCount?: number;
  engineerSnapshot?: EngineerSnapshot;
  reportTextDefaults?: ReportTextDefaults;
  followUpVisits?: FollowUpVisit[];
  /** Review visits issued to the client (set by the server only), by visit id. */
  issuedVisits?: Record<string, { at?: string; free?: boolean }>;
  platformEntry?: PlatformEntryState; // «تعبئة المنصة»: form, finished items, notes moved by hand
  photoTrash?: PhotoTrashEntry[];
  aiReview?: AiReview | null; // The connected AI assistant left the report ready, with what it wants confirmed
  stage?: ReportStage;
  trashedAt?: string; // In «المشاريع المحذوفة» since this time
  withdrawnAt?: string; // Issued, then withdrawn: the client's link and code are closed
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

/** Hand-over from the connected AI assistant (worker/aiTools.ts), shown above the notes until dismissed. */
export interface AiReview {
  at: string;
  by: string;
  summary: string;
  questions: { noteId?: string; text: string }[];
}

/** What a room holds, so the guide asks only about what is there. */
export interface RoomOptions {
  panel?: boolean; // The electrical panel is in this room
  walls?: 'tile' | 'paint' | 'mixed'; // Bathroom, kitchen and laundry walls
  cabinets?: boolean; // Cabinets or wardrobes are installed
}

export type AnnotationShapeType = 'arrow' | 'circle' | 'rect' | 'pin' | 'text';

export interface PhotoAnnotation {
  id: string;
  type: AnnotationShapeType;
  x1: number; // Normalized 0..1
  y1: number; // Normalized 0..1
  x2: number; // Normalized 0..1
  y2: number; // Normalized 0..1
  color: string;
  strokeWidth: number;
  label?: string;
  pinNumber?: number;
}

export interface DefectPhoto {
  id: string;
  url: string;
  storagePath?: string;
  syncState: PhotoSyncState;
  createdAt?: number;
  floor?: string; // Where this photo was taken, once its note covers several places
  room?: string;
}

export interface DefectLocation {
  floor: string;
  room: string;
}

/** Photos (or whole notes) removed in the office photos page, kept so they can be put back. */
export interface PhotoTrashEntry {
  note: DefectItem; // the note as it was, without its photos
  num: number;
  photos: DefectPhoto[];
  whole: boolean;
  at: string;
  markupOf?: string; // the photo the note's markup was drawn on
  mergedInto?: string; // the note was merged after the deletion: its photos go back there
}

export interface DefectItem {
  id: string;
  reportId: string;
  workspaceId: string;
  floor: string;
  room: string;
  locations?: DefectLocation[]; // All places of one merged note (only when 2+; the first mirrors floor/room)
  hiddenLocations?: DefectLocation[]; // Places of its photos the engineer keeps out of the report
  component?: string;
  category: InspectionCategoryId;
  section?: SectionName;
  actionType?: ActionType;
  findingType?: FindingType;
  title: string;
  description?: string;
  sbcCode?: string;
  severity?: DefectSeverity;
  recommendation?: string;
  resolutionStatus: ResolutionStatus;
  reviewComment?: string;
  legacyNo?: string | number;
  legacyAction?: string;
  photoId?: string;
  photoUrl?: string;
  photoStoragePath?: string;
  photoSyncState?: PhotoSyncState;
  voiceNote?: DefectVoiceNote;
  photos?: DefectPhoto[]; // Multi-photo gallery for a single defect (photos[0] mirrors photoId/photoUrl)
  afterPhotoId?: string;
  afterPhotoUrl?: string;
  afterPhotoStoragePath?: string;
  afterPhotoSyncState?: PhotoSyncState;
  annotations?: PhotoAnnotation[];
  approved?: boolean;
  approvedAt?: string;
  isCustom?: boolean;
  aiEditedAt?: string; // Last written by the connected AI assistant; shown until the engineer approves the note
  fromTour?: boolean; // Saved during the tour under a ready name: joins the others of that name by itself
  orderIndex: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PublicReport {
  verifyCode: string;
  reportId: string;
  workspaceId: string;
  title: string;
  propertyType?: string;
  city?: string;
  district?: string;
  deedNumber?: string;
  buildingAgeYears?: number;
  areaSqm?: number;
  clientName?: string;
  inspectionDate?: string;
  followUpDate?: string;
  groupingMode?: GroupingMode;
  inspectedCleanRooms?: string[];
  floorOrder?: string[];
  roomOrder?: string[];
  summaryNote?: string;
  revisionNumber: number;
  firstIssuedAt?: string;
  lastReissuedAt?: string;
  engineerName: string;
  engineerSceNumber: string;
  engineerPhone?: string;
  engineerSpecialty?: string;
  officeName?: string;
  companyLogoDataUrl?: string;
  companyName?: string;
  defectCount?: number;
  criticalCount?: number;
  resolvedCount?: number;
  reportTextDefaults?: ReportTextDefaults;
  followUpVisits?: FollowUpVisit[];
  isValid: boolean;
  updatedAt?: Timestamp | null;
}

export interface PublicVerification {
  verifyCode: string;
  workspaceId: string;
  reportId: string;
  engineerName: string;
  firstIssuedAt: string;
  isValid: boolean;
  updatedAt?: Timestamp | null;
}

export interface ClientRecord {
  id: string;
  workspaceId: string;
  name: string;
  phone?: string;
  email?: string;
  city?: string;
  notes?: string;
  nextFollowUpDate?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PhrasebookTemplate {
  id: string;
  workspaceId?: string;
  component?: string;
  category: InspectionCategoryId;
  section?: SectionName;
  actionType?: ActionType;
  findingType?: FindingType;
  title: string;
  description: string;
  sbcCode: string;
  severity: DefectSeverity;
  recommendation: string;
  isBuiltIn?: boolean;
  isCustom?: boolean;
  shortTitle?: string;
  /** The engineer's version of the library note with this title, not a note of his own. */
  libraryTitle?: string;
  /** With `libraryTitle`: he doesn't want this library note in his lists. */
  hidden?: boolean;
  createdAt?: Timestamp | null;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  audience?: string;
  priceSar: number;
  billingPeriod: 'monthly' | 'pack';
  creditsIncluded: number;
  maxMembers: number;
  features?: string[];
  /** Level of a monthly plan. Older plans have none. */
  tier?: 'basic' | 'pro';
  /** Sold one by one: an extra report or a review visit. */
  unit?: 'report' | 'revisit';
  /** Small words next to the price, e.g. «سعر الإطلاق». */
  priceNote?: string;
  /** «محترف»: free review visits for each report. */
  freeRevisits?: number;
  /** When it first went on sale. */
  startsAt?: Timestamp | null;
  active: boolean;
  sortOrder: number;
  updatedAt?: Timestamp | null;
}

export interface PromoOffer {
  id: string;
  code: string;
  title: string;
  discountType: 'percent' | 'fixed' | 'bonus_credits';
  value: number;
  maxUses: number;
  usedCount: number;
  expiresAt?: string;
  planIds?: string[];
  active: boolean;
  updatedAt?: Timestamp | null;
}

export interface PaymentRequest {
  id: string;
  workspaceId: string;
  workspaceName?: string;
  userId: string;
  userName?: string;
  planId: string;
  planName: string;
  creditsToAdd: number;
  quantity?: number;
  maxMembersToSet?: number;
  basePriceSar?: number;
  discountSar?: number;
  finalPriceSar: number;
  offerCode?: string;
  method: 'bank_transfer' | 'online_gateway';
  transferReference: string;
  senderBank?: string;
  senderName?: string;
  receiptNote?: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CreditLedgerEntry {
  id: string;
  workspaceId: string;
  reportId?: string;
  type: 'initial_publish' | 'reissue_free' | 'purchase_approved' | 'admin_adjustment' | 'trial_grant' | 'monthly_expired' | 'revisit_issue';
  delta: number;
  /** What delta counts; missing = reports. */
  unit?: 'revisit';
  description: string;
  actorUid: string;
  createdAt?: Timestamp | null;
}

export interface PlatformBillingSettings {
  bankName: string;
  accountHolder: string;
  iban: string;
  accountNumber?: string;
  transferInstructions?: string;
  onlineGatewayEnabled?: boolean;
  updatedAt?: Timestamp | null;
}
