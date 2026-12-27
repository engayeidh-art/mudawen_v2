import {
  ActionType,
  DefectItem,
  DefectSeverity,
  FindingType,
  LibraryComponentEntry,
  LibraryFindingItem,
  NotesLibraryData,
  PhrasebookTemplate,
  SectionName,
  SpaceType,
} from '../types/mudawwin';
import { orderRank } from '../lib/defectLocations';

export const SPACE_TYPES: SpaceType[] = [
  'الموقع العام',
  'السطح',
  'الغرف الجافة',
  'المدخل والممرات والدرج',
  'دورات المياه',
  'المطبخ والغسيل',
];

export const SECTIONS: SectionName[] = [
  'إنشاء',
  'تشطيبات',
  'كهرباء',
  'سباكة',
];

export const SECTION_META: Record<
  SectionName,
  { id: SectionName; name: string; shortName: string; shortcut: string; colorClass: string }
> = {
  إنشاء: {
    id: 'إنشاء',
    name: 'إنشائي',
    shortName: 'إنشائي',
    shortcut: '1',
    colorClass: 'text-[#0F5C4D]',
  },
  تشطيبات: {
    id: 'تشطيبات',
    name: 'معماري',
    shortName: 'معماري',
    shortcut: '2',
    colorClass: 'text-[#334155]',
  },
  كهرباء: {
    id: 'كهرباء',
    name: 'كهرباء',
    shortName: 'كهرباء',
    shortcut: '3',
    colorClass: 'text-[#B45309]',
  },
  سباكة: {
    id: 'سباكة',
    name: 'سباكة وتكييف',
    shortName: 'سباكة',
    shortcut: '4',
    colorClass: 'text-[#1D4ED8]',
  },
};

/** The section name people read («إنشائي», «معماري»). Saved notes keep the original key. */
export function sectionLabel(section?: string): string {
  return SECTION_META[section as SectionName]?.name || section || '';
}

/** Field picker colour per section (one colour = one section, so the eye finds it fast). */
export const SECTION_COLORS: Record<SectionName, { hex: string; soft: string; darkText: string }> = {
  إنشاء: { hex: '#0F766E', soft: '#0F766E14', darkText: '#5EEAD4' },
  تشطيبات: { hex: '#7C3AED', soft: '#7C3AED14', darkText: '#C4B5FD' },
  كهرباء: { hex: '#D97706', soft: '#D9770614', darkText: '#FCD34D' },
  سباكة: { hex: '#2563EB', soft: '#2563EB14', darkText: '#93C5FD' },
};

/**
 * Picker tabs (المعماري / السباكة / الكهرباء / أخرى). Display only: a note always keeps a real
 * SectionName, so «أخرى» never reaches the report. The «تشطيبات» tab also holds old «إنشاء» items.
 */
export type PickerTab = Exclude<SectionName, 'إنشاء'> | 'أخرى';

export const PICKER_TABS: PickerTab[] = ['تشطيبات', 'كهرباء', 'سباكة', 'أخرى'];

export const PICKER_TAB_META: Record<
  PickerTab,
  { label: string; hex: string; soft: string }
> = {
  تشطيبات: { label: 'المعماري', hex: SECTION_COLORS['تشطيبات'].hex, soft: SECTION_COLORS['تشطيبات'].soft },
  سباكة: { label: 'السباكة', hex: SECTION_COLORS['سباكة'].hex, soft: SECTION_COLORS['سباكة'].soft },
  كهرباء: { label: 'الكهرباء', hex: SECTION_COLORS['كهرباء'].hex, soft: SECTION_COLORS['كهرباء'].soft },
  أخرى: { label: 'أخرى', hex: '#7587A0', soft: '#7587A01F' },
};

const OTHER_TAB_COMPONENTS = new Set(['الواجهات', 'الدواليب', 'التيار الخفيف', 'التكييف', 'الشفاط']);

export function getPickerTab(component: string, section?: string): PickerTab {
  if (OTHER_TAB_COMPONENTS.has((component || '').trim())) return 'أخرى';
  const sec = normalizeSection(section);
  return sec === 'إنشاء' ? 'تشطيبات' : sec;
}

/** Ready notes of a component that belong to a picker tab, in library order. */
export function getTabFindings(
  library: NotesLibraryData,
  component: string,
  tab: PickerTab
): LibraryFindingItem[] {
  return getFindingsForComponent(library, component).filter(
    (f) => getPickerTab(component, f.section) === tab
  );
}

/** The real section to store on a free note recorded from a picker tab. */
export function sectionForTab(
  library: NotesLibraryData,
  tab: PickerTab | null | undefined,
  component?: string
): SectionName {
  if (tab && tab !== 'أخرى') return tab;
  const first = component ? getFindingsForComponent(library, component)[0] : undefined;
  return first ? normalizeSection(first.section) : 'تشطيبات';
}

/** Text on a picker button. */
export function findingLabel(finding: LibraryFindingItem): string {
  return finding.shortTitle || finding.title;
}

/** Longest button text that still reads well in half the phone's width. */
export const SHORT_LABEL_MAX = 22;

/** Arabic-insensitive text for quick search (no tashkeel, أ/إ/آ = ا, ة = ه, ى = ي). */
export function normalizeArabicSearch(text: string): string {
  return (text || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .trim();
}

export interface LibrarySearchHit {
  component: string;
  finding: LibraryFindingItem;
  index: number;
}

/**
 * Quick search over library findings (title, then component name), limited to `components`
 * when given. Needs 2+ letters. Title matches come first.
 */
export function searchLibraryFindings(
  library: NotesLibraryData,
  query: string,
  components?: string[],
  limit = 12
): LibrarySearchHit[] {
  const q = normalizeArabicSearch(query);
  if (q.length < 2) return [];
  const allowed = components ? new Set(components) : null;
  const titleHits: LibrarySearchHit[] = [];
  const compHits: LibrarySearchHit[] = [];
  const seen = new Set<string>();
  for (const entry of library.components) {
    if (allowed && !allowed.has(entry.component)) continue;
    const compMatch = normalizeArabicSearch(entry.component).includes(q);
    entry.findings.forEach((finding, index) => {
      const key = `${entry.component}::${finding.title}`;
      if (seen.has(key)) return;
      if (normalizeArabicSearch(`${finding.title} ${finding.shortTitle || ''}`).includes(q)) {
        seen.add(key);
        titleHits.push({ component: entry.component, finding, index });
      } else if (compMatch) {
        seen.add(key);
        compHits.push({ component: entry.component, finding, index });
      }
    });
  }
  return [...titleHits, ...compHits].slice(0, limit);
}

export const ACTION_TYPES: ActionType[] = ['طارئ', 'لازم', 'تكميلي'];

export const ACTION_TYPE_META: Record<
  ActionType,
  {
    label: ActionType;
    meaning: string;
    textClass: string;
    borderClass: string;
    bgClass: string;
    hex: string;
    legacySeverity: DefectSeverity;
  }
> = {
  طارئ: {
    label: 'طارئ',
    meaning: 'خطر على السلامة أو ضرر يتفاقم',
    textClass: 'text-[#DC2626] dark:text-[#F87171]',
    borderClass: 'border-[#DC2626]/35',
    bgClass: 'bg-[#FEF2F2] dark:bg-[#2A1215]',
    hex: '#DC2626',
    legacySeverity: 'critical',
  },
  لازم: {
    label: 'لازم',
    meaning: 'خلل يؤثر على الأداء',
    textClass: 'text-[#EA580C] dark:text-[#FB923C]',
    borderClass: 'border-[#EA580C]/35',
    bgClass: 'bg-[#FFF7ED] dark:bg-[#2A190B]',
    hex: '#EA580C',
    legacySeverity: 'medium',
  },
  تكميلي: {
    label: 'تكميلي',
    meaning: 'تشطيب أو تحسين',
    textClass: 'text-[#2563EB] dark:text-[#60A5FA]',
    borderClass: 'border-[#2563EB]/35',
    bgClass: 'bg-[#EFF6FF] dark:bg-[#101E33]',
    hex: '#2563EB',
    legacySeverity: 'note',
  },
};

export const FINDING_TYPES: FindingType[] = ['عيب', 'خلل', 'نقص'];

export const FINDING_TYPE_META: Record<FindingType, { label: FindingType; meaning: string }> = {
  عيب: { label: 'عيب', meaning: 'تنفيذ أو حالة سيئة' },
  خلل: { label: 'خلل', meaning: 'لا يعمل كما يجب' },
  نقص: { label: 'نقص', meaning: 'غير موجود أو غير مكتمل' },
};

export interface FloorRoomGroup {
  floor: string;
  rooms: string[];
  isSingleSpace?: boolean;
}

export const SINGLE_SPACE_FLOORS: string[] = ['الموقع العام', 'السطح'];

export function isSingleSpaceFloor(floor: string): boolean {
  const clean = (floor || '').trim();
  return clean === 'الموقع العام' || clean === 'السطح';
}

export function isApartmentPropertyType(propertyType?: string): boolean {
  const s = (propertyType || '').trim();
  return /شقة|شقه|apartment/i.test(s);
}

// Default Villa template (5 standard levels, NO basement by default; الموقع العام & السطح are direct single spaces)
export const DEFAULT_VILLA_FLOOR_ROOMS: FloorRoomGroup[] = [
  {
    floor: 'الموقع العام',
    rooms: ['الموقع العام'],
    isSingleSpace: true,
  },
  {
    floor: 'الدور الأرضي',
    rooms: [
      'المدخل',
      'مجلس الرجال',
      'مجلس النساء',
      'الصالة',
      'غرفة الطعام',
      'المطبخ',
      'دورة مياه الضيوف',
      'المخزن',
      'الدرج',
    ],
  },
  {
    floor: 'الدور الأول',
    rooms: [
      'الصالة العلوية',
      'غرفة النوم الرئيسية',
      'غرفة نوم 1',
      'غرفة نوم 2',
      'دورة مياه 1',
      'دورة مياه 2',
      'الممرات',
      'الدرج',
    ],
  },
  {
    floor: 'الملحق',
    rooms: ['غرفة الخادمة', 'دورة المياه', 'غرفة الغسيل'],
  },
  {
    floor: 'السطح',
    rooms: ['السطح'],
    isSingleSpace: true,
  },
];

// Default Apartment template (single level "الشقة", no الموقع العام / السطح / extra floors)
export const DEFAULT_APARTMENT_FLOOR_ROOMS: FloorRoomGroup[] = [
  {
    floor: 'الشقة',
    rooms: [
      'المدخل',
      'الصالة',
      'المجلس',
      'المطبخ',
      'غرفة النوم الرئيسية',
      'غرفة نوم 1',
      'دورة مياه 1',
      'دورة مياه 2',
      'البلكونة',
    ],
  },
];

export const DEFAULT_FLOOR_ROOMS_V5: FloorRoomGroup[] = DEFAULT_VILLA_FLOOR_ROOMS;

export function getDefaultFloorsForPropertyType(
  propertyType?: string,
  noRooms?: boolean
): FloorRoomGroup[] {
  const base = isApartmentPropertyType(propertyType)
    ? DEFAULT_APARTMENT_FLOOR_ROOMS
    : DEFAULT_VILLA_FLOOR_ROOMS;
  if (!noRooms) return base;
  // Project without rooms: every floor is ONE space (notes are recorded on the floor itself)
  return base.map((g) => ({ floor: g.floor, rooms: [g.floor], isSingleSpace: true }));
}

/**
 * A new report with rooms starts with the stairs of each floor (an apartment: its entrance); the engineer
 * adds the rooms that are there. Only what a new report saves: older ones keep the rooms they had.
 */
export function startingRooms(
  propertyType?: string,
  keptRooms: string[] = []
): { customRooms: string[]; hiddenRooms: string[] } {
  const first = isApartmentPropertyType(propertyType) ? 'المدخل' : 'الدرج';
  const floors = getDefaultFloorsForPropertyType(propertyType).filter((g) => !g.isSingleSpace);
  return {
    customRooms: [
      ...new Set([...keptRooms, ...floors.filter((g) => !g.rooms.includes(first)).map((g) => `${g.floor}::${first}`)]),
    ],
    hiddenRooms: floors.flatMap((g) => g.rooms.filter((r) => r !== first).map((r) => `${g.floor}::${r}`)),
  };
}

/**
 * Builds the active Floor -> Rooms tree for any report (Desktop & Mobile),
 * respecting propertyType template, custom floors/rooms, engineer removals (hiddenFloors/hiddenRooms),
 * and ALWAYS preserving any floor or room that already has recorded defects.
 */
export function buildFloorRoomTree(
  report: {
    noRooms?: boolean;
    propertyType?: string;
    customFloors?: string[];
    customRooms?: string[];
    hiddenFloors?: string[];
    hiddenRooms?: string[];
    inspectedCleanRooms?: string[];
    floorOrder?: string[];
    roomOrder?: string[];
  },
  defects: Pick<DefectItem, 'floor' | 'room'>[]
): FloorRoomGroup[] {
  const noRooms = Boolean(report.noRooms);
  const defaults = getDefaultFloorsForPropertyType(report.propertyType, noRooms);
  const hiddenFloorsSet = new Set(report.hiddenFloors || []);
  const hiddenRoomsSet = new Set(report.hiddenRooms || []);

  // Track which floors & floor::rooms currently hold defects (never hidden or dropped!)
  const floorsWithDefects = new Set<string>();
  const roomsWithDefects = new Set<string>();
  for (const d of defects) {
    if (d.floor) {
      floorsWithDefects.add(d.floor);
      if (d.room) roomsWithDefects.add(`${d.floor}::${d.room}`);
    }
  }

  const map = new Map<string, Set<string>>();

  for (const def of defaults) {
    if (hiddenFloorsSet.has(def.floor) && !floorsWithDefects.has(def.floor)) {
      continue;
    }
    const visibleRooms = def.rooms.filter((rm) => {
      const key = `${def.floor}::${rm}`;
      if (hiddenRoomsSet.has(key) && !roomsWithDefects.has(key)) return false;
      return true;
    });
    map.set(def.floor, new Set(visibleRooms));
  }

  for (const cf of report.customFloors || []) {
    const clean = (cf || '').trim();
    if (!clean) continue;
    if (hiddenFloorsSet.has(clean) && !floorsWithDefects.has(clean)) continue;
    if (!map.has(clean)) {
      map.set(clean, noRooms || isSingleSpaceFloor(clean) ? new Set([clean]) : new Set());
    }
  }

  for (const entry of [...(report.customRooms || []), ...(report.inspectedCleanRooms || [])]) {
    const [fl, rm] = entry.split('::');
    if (!fl || !rm) continue;
    // Projects without rooms never grow rooms (only the floor itself, e.g. "floor::floor" clean marks)
    if (noRooms && rm !== fl) continue;
    if (hiddenFloorsSet.has(fl) && !floorsWithDefects.has(fl)) continue;
    if (hiddenRoomsSet.has(entry) && !roomsWithDefects.has(entry)) continue;
    // Do not inject "الفناء" or "سطح" as extra sub-rooms inside standard floors unless it has defects
    if (
      !isSingleSpaceFloor(fl) &&
      !roomsWithDefects.has(entry) &&
      /^(الفناء|الفناء الخارجي|سطح|السطح|السطح العلوي)$/.test(rm.trim())
    ) {
      continue;
    }
    if (!map.has(fl)) map.set(fl, new Set());
    map.get(fl)!.add(rm);
  }

  // Always preserve every defect's floor & room
  for (const d of defects) {
    if (!d.floor) continue;
    if (!map.has(d.floor)) map.set(d.floor, new Set());
    if (d.room) {
      map.get(d.floor)!.add(d.room);
    } else if (noRooms || isSingleSpaceFloor(d.floor)) {
      map.get(d.floor)!.add(d.floor);
    }
  }

  const floors = Array.from(map.entries()).sort(
    ([a], [b]) => orderRank(report.floorOrder, a) - orderRank(report.floorOrder, b)
  );
  return floors.map(([floor, roomsSet]) => {
    const rooms = Array.from(roomsSet).sort(
      (a, b) => orderRank(report.roomOrder, `${floor}::${a}`) - orderRank(report.roomOrder, `${floor}::${b}`)
    );
    const singleSpace =
      (noRooms || isSingleSpaceFloor(floor)) &&
      (rooms.length === 0 || (rooms.length === 1 && rooms[0] === floor));
    return {
      floor,
      rooms: singleSpace ? [floor] : rooms,
      isSingleSpace: singleSpace,
    };
  });
}

// Auto-infer space type from floor & room name (engineer can always override manually)
export function inferSpaceTypeFromRoom(floor: string, room: string): SpaceType {
  const f = (floor || '').trim();
  const r = (room || '').trim();
  const combined = `${f} ${r}`;

  if (f === 'الموقع العام' || r === 'الموقع العام') {
    return 'الموقع العام';
  }
  if (f === 'السطح' || r === 'السطح' || /سطح|برابيت|خزان علوي|خزانات/.test(r)) {
    return 'السطح';
  }
  if (/دورة|حمام|مغسل|شاور|مرحاض|مياه/.test(r)) {
    return 'دورات المياه';
  }
  if (/مطبخ|غسيل|بوفيه|تحضير/.test(r)) {
    return 'المطبخ والغسيل';
  }
  if (/مدخل|ممر|ممرات|درج|سلم|موزع|بهو|مصعد/.test(r)) {
    return 'المدخل والممرات والدرج';
  }
  if (
    f === 'الحوش والسور' ||
    /حوش|فناء|سور|أسوار|واجهة|واجهات|كراج|بواب|موقف|مظل|خزان أرضي|حديق|زراع|مسبح|منهل|مناهل|غرفة تفتيش|بلكون/.test(
      combined
    )
  ) {
    return 'الموقع العام';
  }
  return 'الغرف الجافة';
}

export function normalizeSection(raw?: string): SectionName {
  if (!raw) return 'تشطيبات';
  const s = raw.trim();
  if (
    s === 'إنشاء' ||
    s === 'انشاء' ||
    s === 'الإنشاء والعزل' ||
    s === 'structural' ||
    s === 'envelope' ||
    /إنشاء|انشاء|إنشائ|انشائ|عزل|هيكل|خرسان/.test(s)
  ) {
    return 'إنشاء';
  }
  if (
    s === 'كهرباء' ||
    s === 'الكهرباء والسلامة' ||
    s === 'electrical' ||
    /كهرب|سلامة|إنذار|انذار|حريق/.test(s)
  ) {
    return 'كهرباء';
  }
  if (
    s === 'سباكة' ||
    s === 'السباكة والتكييف' ||
    s === 'plumbing' ||
    s === 'hvac' ||
    /سباك|تكييف|صحي|صرف|تهوية|مياه|ميكانيك/.test(s)
  ) {
    return 'سباكة';
  }
  return 'تشطيبات';
}

export function normalizeActionType(rawAction?: string, legacySeverity?: string): ActionType {
  const a = (rawAction || '').trim();
  if (a === 'طارئ' || a === 'لازم' || a === 'تكميلي') return a;
  if (legacySeverity === 'critical') return 'طارئ';
  if (legacySeverity === 'note') return 'تكميلي';
  return 'لازم';
}

export function normalizeFindingType(raw?: string): FindingType {
  const f = (raw || '').trim();
  if (f === 'عيب' || f === 'خلل' || f === 'نقص') return f;
  return 'عيب';
}

export function actionTypeToLegacySeverity(action: ActionType): DefectSeverity {
  return ACTION_TYPE_META[action].legacySeverity;
}

export function getDefectSection(defect: Pick<DefectItem, 'section' | 'category'>): SectionName {
  return normalizeSection(defect.section || defect.category);
}

/**
 * What the report shows as «المرجع». The engineer's own text wins. Otherwise safety and function notes name
 * the Saudi code book of their trade (a general reference, never a clause), and finishing notes say «جودة الأعمال».
 */
export function getDefectReference(
  defect: Pick<DefectItem, 'sbcCode' | 'section' | 'category' | 'component' | 'actionType' | 'severity'>
): string {
  const own = (defect.sbcCode || '').trim();
  // Leftover chat lines pasted from an AI answer are not a reference
  if (own && !/أخبرني|أرسل لي|أعدّ?لها|فالمكوّن/.test(own)) return own;
  const action = getDefectActionType(defect);
  if (action === 'تكميلي') return QUALITY_REFERENCE;
  if (/تكييف/.test(defect.component || '')) return 'الكود السعودي الميكانيكي SBC 501';
  switch (getDefectSection(defect)) {
    case 'كهرباء':
      return 'الكود السعودي الكهربائي SBC 401';
    case 'سباكة':
      return 'الكود السعودي للتمديدات الصحية SBC 701';
    case 'إنشاء':
      return 'كود البناء السعودي الإنشائي SBC 304';
    default:
      return action === 'طارئ' ? 'الكود السعودي للمباني السكنية SBC 1101' : QUALITY_REFERENCE;
  }
}

export const QUALITY_REFERENCE = 'جودة الأعمال والتشطيب';

export function getDefectActionType(defect: Pick<DefectItem, 'actionType' | 'severity'>): ActionType {
  return normalizeActionType(defect.actionType, defect.severity);
}

export function getDefectFindingType(defect: Pick<DefectItem, 'findingType'>): FindingType {
  return normalizeFindingType(defect.findingType);
}

export function isValidComponentName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const clean = name.trim();
  if (!clean) return false;
  // Reject numeric index artifacts like "0", "1", "2", "3", "4"
  if (/^\d+$/.test(clean)) return false;
  return true;
}

export function getAllLibraryComponentNames(library: NotesLibraryData): string[] {
  if (!library || !Array.isArray(library.components)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of library.components) {
    if (entry && isValidComponentName(entry.component)) {
      const clean = entry.component.trim();
      if (!seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
  }
  return out;
}

export function getComponentsForSpaceType(library: NotesLibraryData, spaceType: SpaceType): string[] {
  const entry = library.spaceTypes.find((s) => s.type === spaceType);
  if (entry && Array.isArray(entry.components)) {
    const valid = entry.components.filter(isValidComponentName).map((c) => c.trim());
    if (valid.length > 0) return valid;
  }
  return getAllLibraryComponentNames(library);
}

export interface LibrarySpaceGroup {
  type: SpaceType;
  components: string[];
}

/**
 * The full library in its own structure (space type -> components), for the
 * "show every item" customization. Each component is listed once, under the first
 * space type that has it; `firstType` (the current room's type) is put on top.
 */
export function getLibrarySpaceGroups(
  library: NotesLibraryData,
  firstType?: SpaceType
): LibrarySpaceGroup[] {
  const types = [...SPACE_TYPES];
  if (firstType && types.includes(firstType)) {
    types.splice(types.indexOf(firstType), 1);
    types.unshift(firstType);
  }
  const seen = new Set<string>();
  const groups: LibrarySpaceGroup[] = [];
  for (const type of types) {
    const entry = library.spaceTypes.find((s) => s.type === type);
    const comps = (entry?.components || [])
      .filter(isValidComponentName)
      .map((c) => c.trim())
      .filter((c) => !seen.has(c));
    comps.forEach((c) => seen.add(c));
    if (comps.length > 0) groups.push({ type, components: comps });
  }
  // Components not linked to any space type go with the last group so nothing is hidden
  const leftovers = getAllLibraryComponentNames(library).filter((c) => !seen.has(c));
  if (leftovers.length > 0) {
    if (groups.length > 0) groups[groups.length - 1].components.push(...leftovers);
    else groups.push({ type: firstType || SPACE_TYPES[0], components: leftovers });
  }
  return groups;
}

/** Space groups for a picker: the whole library when showAll, else just the room's own space type. */
export function getPickerSpaceGroups(
  library: NotesLibraryData,
  roomSpaceType: SpaceType,
  showAll: boolean
): LibrarySpaceGroup[] {
  if (showAll) return getLibrarySpaceGroups(library, roomSpaceType);
  return [{ type: roomSpaceType, components: getComponentsForSpaceType(library, roomSpaceType) }];
}

/** Flat component list for a picker (whole library when showAll). */
/**
 * Field pickers: one plain list per section. With the whole library shown, items are NOT split
 * under space-type headings (that scattered plumbing over several places), just library order.
 */
export function getFieldPickerGroups(
  library: NotesLibraryData,
  roomSpaceType: SpaceType,
  showAll: boolean
): LibrarySpaceGroup[] {
  if (showAll) return [{ type: roomSpaceType, components: getAllLibraryComponentNames(library) }];
  return getPickerSpaceGroups(library, roomSpaceType, false);
}

/** Only the items that have ready notes in this section; structural notes use the finishing items. */
export function componentsForSection(
  library: NotesLibraryData,
  components: string[],
  section: SectionName
): string[] {
  const wanted = section === 'إنشاء' ? 'تشطيبات' : section;
  return components.filter((c) =>
    getFindingsForComponent(library, c).some((f) => {
      const s = normalizeSection(f.section);
      return (s === 'إنشاء' ? 'تشطيبات' : s) === wanted;
    })
  );
}

export function getPickerComponents(
  library: NotesLibraryData,
  roomSpaceType: SpaceType,
  showAll: boolean
): string[] {
  return getPickerSpaceGroups(library, roomSpaceType, showAll).flatMap((g) => g.components);
}

export function getFindingsForComponent(library: NotesLibraryData, componentName: string): LibraryFindingItem[] {
  const entry = library.components.find((c) => c.component === componentName);
  return entry ? entry.findings : [];
}

export function flattenLibraryToTemplates(library: NotesLibraryData): PhrasebookTemplate[] {
  const list: PhrasebookTemplate[] = [];
  library.components.forEach((comp, cIdx) => {
    comp.findings.forEach((f, fIdx) => {
      const section = normalizeSection(f.section);
      const actionType = normalizeActionType(f.actionType);
      const findingType = normalizeFindingType(f.findingType);
      list.push({
        id: `lib_${cIdx}_${fIdx}`,
        component: comp.component,
        category: section,
        section,
        actionType,
        findingType,
        severity: actionTypeToLegacySeverity(actionType),
        title: f.title,
        description: f.description,
        recommendation: f.recommendation,
        sbcCode: f.reference || '',
        isBuiltIn: true,
      });
    });
  });
  return list;
}

export const DEFAULT_NOTES_LIBRARY_V5: NotesLibraryData = {
  about: 'مكتبة مدوّن الهندسية (الإصدار 5): نوع الفراغ › المكوّن › الملاحظة. القسم يتحدد لكل ملاحظة.',
  version: 'v5',
  spaceTypes: [
    {
      type: 'الموقع العام',
      components: [
        'الأسوار',
        'الواجهات',
        'أرضيات الفناء',
        'البوابات وباب الكراج',
        'الخزان الأرضي',
        'المنطقة الزراعية',
        'غرف التفتيش (المناهل)',
        'شبكة الغاز',
        'الأفياش (خارجي)',
        'الإنارة (خارجي)',
        'الجرس والإنتركم والتمديدات',
        'العداد ولوحة التوزيع',
        'مظلات المواقف',
        'المسبح',
      ],
    },
    {
      type: 'السطح',
      components: [
        'العزل وتصريف الأمطار',
        'حاجز السطح (البرابيت)',
        'باب السطح',
        'الخزان العلوي ومضخته',
        'وحدات التكييف الخارجية',
        'العناصر الخرسانية الظاهرة',
        'الأفياش (خارجي)',
        'الإنارة (خارجي)',
        'التمديدات الظاهرة (خارجي)',
        'أرضية السطح',
      ],
    },
    {
      type: 'الغرف الجافة',
      components: [
        'الجدران والدهانات',
        'الأسقف',
        'الأرضيات والوزرات',
        'الأبواب',
        'النوافذ والجلسات',
        'الأفياش والمفاتيح',
        'الإنارة',
        'التكييف',
        'التمديدات والتيار الخفيف',
        'الدرابزين',
      ],
    },
    {
      type: 'المدخل والممرات والدرج',
      components: [
        'الجدران والدهانات',
        'الأسقف',
        'الأرضيات والوزرات',
        'الأبواب',
        'النوافذ والجلسات',
        'الأفياش والمفاتيح',
        'الإنارة',
        'الباب الرئيسي',
        'الدرج',
        'الدرابزين',
        'لوحة التوزيع والقواطع',
        'الإنتركم (الشاشة الداخلية)',
      ],
    },
    {
      type: 'دورات المياه',
      components: [
        'الجدران والدهانات',
        'الأسقف',
        'البلاط (أرضيات وجدران)',
        'الأبواب',
        'النوافذ والجلسات',
        'الأفياش والمفاتيح',
        'الإنارة',
        'التغذية والمحابس',
        'المغسلة وخلاطها',
        'المرحاض والشطاف',
        'الدش وحوض الاستحمام',
        'الصفايات',
        'السخان',
        'الشفاط',
      ],
    },
    {
      type: 'المطبخ والغسيل',
      components: [
        'الجدران والدهانات',
        'الأسقف',
        'البلاط (أرضيات وجدران)',
        'الأبواب',
        'النوافذ والجلسات',
        'الأفياش والمفاتيح',
        'الإنارة',
        'التغذية والمحابس',
        'المغسلة وخلاطها',
        'الصفايات',
        'السخان',
        'الشفاط',
        'رخام المطبخ',
        'دواليب المطبخ',
        'شبكة الغاز',
        'نقطة الغسالة',
      ],
    },
  ],
  components: [
    {
      component: 'الأسوار',
      findings: [
        {
          title: 'تشقق بالسور',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'شرخ ظاهر في جدار السور، غالباً بسبب التمدد الحراري أو هبوط بسيط في التأسيس.',
          recommendation: 'يُنصح بتحديد سبب الشرخ ومعالجته بمادة إصلاح مرنة، ومتابعته إن كان يتسع.',
        },
        {
          title: 'عدم تركيب فواصل التمدد',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'السور ممتد بطول كبير بدون فواصل تمدد، مما يسبب تشققات مع تغير الحرارة.',
          recommendation: 'يُنصح بعمل فواصل تمدد على مسافات مناسبة وتعبئتها بمادة مرنة.',
        },
        {
          title: 'تقشر الدهان',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'انفصال طبقة الدهان عن سطح السور في أجزاء منه.',
          recommendation: 'يُنصح بإزالة الأجزاء المتقشرة ومعالجة السطح ثم إعادة الدهان.',
        },
        {
          title: 'اختلاف لون الدهان بالسور',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'تفاوت واضح في درجة لون الدهان بين أجزاء السور.',
          recommendation: 'يُنصح بإعادة دهان الأجزاء المختلفة بلون موحد.',
        },
      ],
    },
    {
      component: 'الواجهات',
      findings: [
        {
          title: 'تشققات بالواجهة',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تشققات ظاهرة في لياسة أو تكسية الواجهة الخارجية.',
          recommendation: 'يُنصح بتحديد نوع التشقق ومعالجته ثم إعادة التشطيب، مع العزل إن لزم.',
        },
        {
          title: 'تقشر الدهان',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'انفصال طبقة الدهان عن سطح الواجهة في أجزاء منها.',
          recommendation: 'يُنصح بإزالة الأجزاء المتقشرة ومعالجة السطح ثم إعادة الدهان.',
        },
        {
          title: 'عدم تجانس في دهان الجدار الخارجي',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'يوجد تفاوت في لون دهان الجدار الخارجي في أحد المواضع.',
          recommendation: 'إعادة دهان الموضع بلون مطابق للجدار حتى يتجانس اللون.',
        },
        {
          title: 'فراغ غير معالج في فاصل التمدد',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'فاصل التمدد فيه فراغ غير معبأ.',
          recommendation: 'تعبئة الفراغ بمادة مرنة مناسبة لفواصل التمدد، وإحكام إغلاقه.',
        },
      ],
    },
    {
      component: 'أرضيات الفناء',
      findings: [
        {
          title: 'ميول خاطئة',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'ميول أرضية الفناء لا توجّه المياه بعيداً عن المبنى، وتتجمع المياه في بعض المواقع.',
          recommendation: 'يُنصح بتعديل الميول باتجاه نقاط التصريف وبعيداً عن الجدران.',
        },
        {
          title: 'تطبيل بالبلاط',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'صوت أجوف عند الطرق على البلاط، يدل على فراغ أسفله وضعف التصاقه.',
          recommendation: 'يُنصح بفك القطع المطبلة وإعادة تركيبها بمادة لاصقة كاملة.',
        },
        {
          title: 'فواصل الأرضية غير معبأة أو تالفة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'فواصل البلاط مفتوحة أو متآكلة، وتسمح بدخول المياه أسفل الأرضية.',
          recommendation: 'يُنصح بتنظيف الفواصل وإعادة تعبئتها بمادة مناسبة للخارج.',
        },
        {
          title: 'لا يوجد فواصل تمدد',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'أرضية الفناء ممتدة بمساحة كبيرة بدون فواصل تمدد.',
          recommendation: 'يُنصح بعمل فواصل تمدد على مسافات مناسبة وتعبئتها بمادة مرنة.',
        },
        {
          title: 'فراغات في بلاط الإنترلوك',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'بلاط الإنترلوك فيه فراغات غير معبأة في أكثر من موقع في الفناء.',
          recommendation: 'تعبئة جميع الفراغات بقطع إنترلوك مقصوصة بالمقاس أو بمادة تعبئة مناسبة، وإحكام التثبيت.',
        },
      ],
    },
    {
      component: 'البوابات وباب الكراج',
      findings: [
        {
          title: 'لا تغلق بإحكام',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'البوابة لا تنطبق بالكامل على الإطار أو القفل لا يمسك.',
          recommendation: 'يُنصح بضبط المفصلات أو المسار والقفل حتى تغلق بإحكام.',
        },
        {
          title: 'صدأ',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'ظهور صدأ على أجزاء من البوابة أو إطارها.',
          recommendation: 'يُنصح بإزالة الصدأ ودهانها بطبقة مانعة للصدأ.',
        },
        {
          title: 'لا يعمل',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'محرك باب الكراج لا يستجيب للتشغيل.',
          recommendation: 'يُنصح بفحص المحرك والتوصيلات الكهربائية من مختص.',
        },
        {
          title: 'لا يوجد حساس أمان',
          section: 'تشطيبات',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'باب الكراج الآلي بدون حساس يوقفه عند وجود عائق، وهذا خطر على الأشخاص والسيارات.',
          recommendation: 'يُنصح بتركيب حساس أمان واختبار توقف الباب عند العائق.',
        },
        {
          title: 'يصدر أصوات',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'صوت احتكاك أو طقطقة أثناء فتح أو إغلاق الباب.',
          recommendation: 'يُنصح بتشحيم المسار والعجلات وضبط التركيب.',
        },
        {
          title: 'لا يفتح كامل أو منحرف',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'الباب يتوقف قبل الفتح الكامل أو يميل عن مساره.',
          recommendation: 'يُنصح بضبط المسار والزنبركات أو المحرك من مختص.',
        },
      ],
    },
    {
      component: 'الخزان الأرضي',
      findings: [
        {
          title: 'غطاء الخزان غير محكم',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'غطاء الخزان لا يغلق بإحكام، ويسمح بدخول الأتربة والحشرات.',
          recommendation: 'يُنصح بتركيب غطاء محكم الإغلاق ومناسب للخزانات.',
        },
        {
          title: 'عدم وجود شبك حماية',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'فتحات الخزان بدون شبك يمنع دخول الحشرات والأوساخ.',
          recommendation: 'يُنصح بتركيب شبك مقاوم للصدأ على الفتحات.',
        },
        {
          title: 'عدم وجود عزل لحلق الخزان',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'رقبة الخزان بدون عزل، ويمكن أن تتسرب منها المياه السطحية للخزان.',
          recommendation: 'يُنصح بعزل رقبة الخزان ورفعها عن منسوب الأرض.',
        },
        {
          title: 'المضخة الأرضية: تسريب',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تسريب مياه من جسم المضخة أو وصلاتها.',
          recommendation: 'يُنصح بإصلاح التسريب أو استبدال الجزء التالف.',
        },
        {
          title: 'المضخة الأرضية: عدم تثبيت',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'المضخة غير مثبتة على قاعدة، وتهتز أثناء التشغيل.',
          recommendation: 'يُنصح بتثبيتها على قاعدة مستوية مع فواصل مطاطية.',
        },
        {
          title: 'ارتفاع ملوحة المياه (TDS)',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'قراءة الأملاح الذائبة في مياه الخزان أعلى من الحد المعتاد لمياه الشرب.',
          recommendation: 'يُنصح بتنظيف الخزان والتأكد من مصدر المياه، وتركيب فلتر إن لزم.',
        },
      ],
    },
    {
      component: 'المنطقة الزراعية',
      findings: [
        {
          title: 'عدم وجود عزل للمنطقة الزراعية',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'الزراعة ملاصقة للجدار أو السور بدون عزل، ومياه الري تصل للجدار والتربة القريبة من الأساسات.',
          recommendation: 'يُنصح بعزل الجدار الملاصق أو عمل حوض زراعي معزول، وإبعاد الري عن المبنى.',
        },
        {
          title: 'تجمّع مياه وسوء تصريف',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تتجمع مياه الري أو الأمطار في المنطقة الزراعية ولا تُصرّف.',
          recommendation: 'يُنصح بتعديل الميول أو عمل تصريف بعيداً عن المبنى.',
        },
        {
          title: 'محبس ري لا يعمل أو يسرب',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'محبس الري لا يقفل بالكامل أو يسرب مياه.',
          recommendation: 'يُنصح بإصلاح المحبس أو استبداله.',
        },
        {
          title: 'غياب محبس ري',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'خط الري بدون محبس مستقل للتحكم فيه.',
          recommendation: 'يُنصح بتركيب محبس مستقل لخط الري.',
        },
      ],
    },
    {
      component: 'غرف التفتيش (المناهل)',
      findings: [
        {
          title: 'غطاء غرفة التفتيش مكسور أو غير محكم',
          section: 'سباكة',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'غطاء غرفة التفتيش مكسور أو غير مستقر، وقد يسبب سقوط أو انبعاث روائح.',
          recommendation: 'يُنصح باستبدال الغطاء بغطاء محكم مناسب للأحمال.',
        },
        {
          title: 'رائحة صرف حول غرفة التفتيش',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'انبعاث رائحة صرف صحي حول غرفة التفتيش.',
          recommendation: 'يُنصح بفحص الغطاء والوصلات وتنظيف الغرفة.',
        },
        {
          title: 'غطاء منهل مغطى بمواد التغطية وبقايا الإيبوكسي',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'غطاء المنهل مغطى ببقايا مواد التغطية المستخدمة أثناء صب الإيبوكسي، ومتراكم عليه الأتربة والمخلفات.',
          recommendation: 'إزالة مواد التغطية وبقايا الإيبوكسي وتنظيف الغطاء، والتحقق من إمكانية فتحه بسهولة.',
        },
      ],
    },
    {
      component: 'شبكة الغاز',
      findings: [
        {
          title: 'رائحة أو اشتباه تسرب غاز',
          section: 'سباكة',
          actionType: 'طارئ',
          findingType: 'خلل',
          description: 'رائحة غاز ملحوظة حول الشبكة أو الأسطوانات.',
          recommendation: 'يُنصح بإغلاق المحبس الرئيسي فوراً وفحص الشبكة من مختص.',
        },
        {
          title: 'غياب محبس قفل رئيسي للغاز',
          section: 'سباكة',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'شبكة الغاز بدون محبس رئيسي يقفل التغذية بالكامل.',
          recommendation: 'يُنصح بتركيب محبس رئيسي في مكان سهل الوصول.',
        },
        {
          title: 'مواسير غاز غير محمية',
          section: 'سباكة',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'مواسير الغاز مكشوفة ومعرضة للصدم أو الشمس بدون حماية.',
          recommendation: 'يُنصح بحمايتها بغطاء أو طلاء مناسب.',
        },
        {
          title: 'مواسير غاز غير مثبتة',
          section: 'سباكة',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'مواسير الغاز غير مثبتة بالجدار على مسافات منتظمة.',
          recommendation: 'يُنصح بتثبيتها بمشابك مناسبة واختبار الشبكة ضد التسرب.',
        },
      ],
    },
    {
      component: 'الأفياش (خارجي)',
      findings: [
        {
          title: 'غياب أرضي',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'الفيش بدون توصيل أرضي، وهذا يرفع خطر الصعق.',
          recommendation: 'يُنصح بتوصيل الأرضي بواسطة كهربائي مرخص.',
        },
        {
          title: 'فيش لا يعمل',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'لا يوجد تيار في الفيش عند الاختبار.',
          recommendation: 'يُنصح بفحص التوصيلات والقاطع وإصلاحه.',
        },
        {
          title: 'غطاء مكسور',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'غطاء الفيش مكسور ويكشف الأجزاء الداخلية.',
          recommendation: 'يُنصح باستبدال الغطاء.',
        },
        {
          title: 'فيش خارجي بدون حماية',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'فيش خارجي بدون غطاء مقاوم للمياه والغبار.',
          recommendation: 'يُنصح بتركيب فيش أو غطاء مقاوم للمياه.',
        },
        {
          title: 'قطبية الفيش معكوسة',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'توصيل الطرف الحار والمحايد معكوس في الفيش.',
          recommendation: 'يُنصح بتصحيح التوصيل بواسطة كهربائي مرخص.',
        },
      ],
    },
    {
      component: 'الإنارة (خارجي)',
      findings: [
        {
          title: 'إنارة لا تعمل',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'وحدة الإنارة لا تضيء عند التشغيل.',
          recommendation: 'يُنصح بفحص اللمبة والتوصيل وإصلاحه.',
        },
        {
          title: 'أسلاك مكشوفة',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'أسلاك كهربائية مكشوفة عند وحدة الإنارة.',
          recommendation: 'يُنصح بعزل الأسلاك وتغطيتها بعلبة توصيل.',
        },
        {
          title: 'وحدة إنارة غير مثبتة',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'وحدة الإنارة غير مثبتة جيداً ومتدلية أو متحركة.',
          recommendation: 'يُنصح بتثبيتها بشكل محكم.',
        },
        {
          title: 'وميض بالإنارة',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'الإنارة ترمش أثناء التشغيل.',
          recommendation: 'يُنصح بفحص اللمبة والمحول والتوصيل.',
        },
        {
          title: 'إنارة خارجية بدون حماية من الماء',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'وحدة إنارة خارجية غير مقاومة للمياه.',
          recommendation: 'يُنصح باستبدالها بوحدة مناسبة للخارج.',
        },
        {
          title: 'غياب إنارة بمنطقة',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'منطقة بدون إنارة كافية مثل المدخل أو الممرات الخارجية.',
          recommendation: 'يُنصح بإضافة نقطة إنارة مناسبة.',
        },
        {
          title: 'آثار دهان على وحدة الإنارة',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'بقع دهان على وحدة الإنارة أو غطائها.',
          recommendation: 'يُنصح بتنظيفها أو استبدال الغطاء.',
        },
      ],
    },
    {
      component: 'الجرس والإنتركم والتمديدات',
      findings: [
        {
          title: 'الجرس لا يعمل',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'الجرس لا يصدر صوتاً عند الضغط.',
          recommendation: 'يُنصح بفحص الجرس والتوصيل وإصلاحه.',
        },
        {
          title: 'الإنتركم لا يعمل',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'وحدة الإنتركم الخارجية لا تعمل.',
          recommendation: 'يُنصح بفحص الوحدة والتوصيل من مختص.',
        },
        {
          title: 'فتح الباب عن بعد لا يعمل',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'خاصية فتح الباب من الإنتركم لا تعمل.',
          recommendation: 'يُنصح بفحص القفل الكهربائي والتوصيل.',
        },
        {
          title: 'كيابل مكشوفة غير محمية',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'كيابل كهربائية ظاهرة بدون مواسير حماية.',
          recommendation: 'يُنصح بتمديدها داخل مواسير حماية مناسبة للخارج.',
        },
        {
          title: 'وصلات غير معزولة',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'وصلات أسلاك مكشوفة بدون عزل أو علبة توصيل.',
          recommendation: 'يُنصح بعزلها داخل علب توصيل مغلقة.',
        },
        {
          title: 'تمديدات عشوائية',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تمديدات ممدودة بشكل غير منظم وغير مثبتة.',
          recommendation: 'يُنصح بإعادة تنظيمها وتثبيتها داخل مواسير.',
        },
      ],
    },
    {
      component: 'العداد ولوحة التوزيع',
      findings: [
        {
          title: 'صندوق العداد متضرر',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'صندوق العداد مكسور أو بابه لا يغلق.',
          recommendation: 'يُنصح بإصلاح الصندوق أو استبداله.',
        },
        {
          title: 'موصل أرضي مقطوع',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'سلك التأريض الرئيسي مقطوع أو غير متصل.',
          recommendation: 'يُنصح بإعادة توصيل التأريض واختباره بواسطة كهربائي مرخص.',
        },
        {
          title: 'لوحة غير مغطاة أو فيها فراغات مفتوحة',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'اللوحة بدون غطاء أو فيها فتحات تكشف الأجزاء المكهربة.',
          recommendation: 'يُنصح بتركيب الغطاء وسد الفتحات بأغطية مناسبة.',
        },
        {
          title: 'قاطع بدون تسمية',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'القواطع بدون تسمية توضح الدوائر التي تغذيها.',
          recommendation: 'يُنصح بتسمية كل قاطع حسب دائرته.',
        },
        {
          title: 'أسلاك غير مرتبة',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'الأسلاك داخل اللوحة متشابكة وغير منظمة.',
          recommendation: 'يُنصح بإعادة ترتيبها وتثبيتها بواسطة كهربائي مرخص.',
        },
        {
          title: 'غياب القاطع الرئيسي',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'اللوحة بدون قاطع رئيسي يفصل التغذية بالكامل.',
          recommendation: 'يُنصح بتركيب قاطع رئيسي مناسب للحمل.',
        },
        {
          title: 'آثار احتراق أو تغير لون',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'آثار احتراق أو اسوداد على القواطع أو الأسلاك.',
          recommendation: 'يُنصح بفحص اللوحة فوراً بواسطة كهربائي مرخص واستبدال التالف.',
        },
      ],
    },
    {
      component: 'مظلات المواقف',
      findings: [
        {
          title: 'صدأ بالهيكل',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'ظهور صدأ على هيكل المظلة المعدني.',
          recommendation: 'يُنصح بإزالة الصدأ ودهان الهيكل بطبقة مانعة للصدأ.',
        },
        {
          title: 'تلف أو تمزق القماش',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'قماش المظلة متمزق أو متهالك من الشمس.',
          recommendation: 'يُنصح باستبدال القماش التالف.',
        },
        {
          title: 'أعمدة غير مثبتة',
          section: 'إنشاء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'أعمدة المظلة غير ثابتة وتتحرك، وقد تسقط مع الرياح.',
          recommendation: 'يُنصح بتثبيت الأعمدة بقواعد مناسبة وفحص الهيكل.',
        },
        {
          title: 'سوء تصريف مياه الأمطار من المظلة',
          section: 'إنشاء',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'مياه الأمطار تتجمع على المظلة أو تنزل على الممرات.',
          recommendation: 'يُنصح بتعديل ميول المظلة أو إضافة مزراب.',
        },
      ],
    },
    {
      component: 'المسبح',
      findings: [
        {
          title: 'كسر بالبلاط',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'قطع بلاط مكسورة في أرضية أو جدران المسبح أو حوله.',
          recommendation: 'يُنصح باستبدال القطع المكسورة بنفس النوع.',
        },
        {
          title: 'إنارة المسبح لا تعمل أو بدون حماية',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'خلل',
          description: 'إنارة المسبح لا تعمل أو غير محمية ضد المياه، وهذا خطر صعق.',
          recommendation: 'يُنصح بفحصها بواسطة كهربائي مرخص والتأكد من وجود قاطع تسرب.',
        },
        {
          title: 'المضخة أو الفلتر لا يعمل',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'مضخة أو فلتر المسبح لا يعمل، والمياه لا تدور ولا تتنقى.',
          recommendation: 'يُنصح بفحص المضخة والفلتر وإصلاحهما.',
        },
        {
          title: 'غياب سياج أو غطاء حماية للأطفال',
          section: 'تشطيبات',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'المسبح بدون سياج أو غطاء يمنع سقوط الأطفال.',
          recommendation: 'يُنصح بتركيب سياج بباب ذاتي الإغلاق أو غطاء أمان.',
        },
        {
          title: 'غياب الدرج أو المقابض',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'المسبح بدون درج أو مقابض للنزول والخروج.',
          recommendation: 'يُنصح بتركيب درج أو مقابض مقاومة للصدأ.',
        },
      ],
    },
    {
      component: 'العزل وتصريف الأمطار',
      findings: [
        {
          title: 'عدم تركيب مزراب السطح',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'السطح بدون مزراب لتصريف مياه الأمطار.',
          recommendation: 'يُنصح بتركيب مزاريب كافية في نقاط التصريف.',
        },
        {
          title: 'تلف أو انفصال طبقة العزل المائي',
          section: 'إنشاء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'طبقة العزل المائي متشققة أو منفصلة في أجزاء من السطح.',
          recommendation: 'يُنصح بإصلاح العزل في المواقع التالفة واختباره بالغمر.',
        },
        {
          title: 'عدم رفع العزل على الجدران بارتفاع كافٍ',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'العزل المائي لا يرتفع على الجدران المحيطة بالسطح بالقدر الكافي.',
          recommendation: 'يُنصح برفع العزل على الجدران وتغطيته بالشكل المناسب.',
        },
        {
          title: 'غياب العزل الحراري للسطح',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'لا يظهر وجود عزل حراري في السطح.',
          recommendation: 'يُنصح بإضافة طبقة عزل حراري مناسبة.',
        },
      ],
    },
    {
      component: 'حاجز السطح (البرابيت)',
      findings: [
        {
          title: 'ارتفاع غير كافٍ',
          section: 'إنشاء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'ارتفاع حاجز السطح أقل من الحد الآمن لمنع السقوط.',
          recommendation: 'يُنصح برفع الحاجز أو إضافة درابزين للوصول للارتفاع الآمن.',
        },
        {
          title: 'تشققات',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تشققات ظاهرة في جدار الحاجز.',
          recommendation: 'يُنصح بمعالجة التشققات ثم إعادة التشطيب.',
        },
        {
          title: 'اختلاف اللون',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'تفاوت في درجة لون الدهان على الحاجز.',
          recommendation: 'يُنصح بإعادة الدهان بلون موحد.',
        },
        {
          title: 'تقشر',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'تقشر الدهان أو اللياسة على الحاجز.',
          recommendation: 'يُنصح بإزالة الأجزاء المتقشرة وإعادة التشطيب.',
        },
      ],
    },
    {
      component: 'باب السطح',
      findings: [
        {
          title: 'لا يغلق بإحكام',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'باب السطح لا ينطبق على الحلق بالكامل.',
          recommendation: 'يُنصح بضبط المفصلات والقفل.',
        },
        {
          title: 'صدأ',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'ظهور صدأ على الباب أو الحلق.',
          recommendation: 'يُنصح بإزالة الصدأ ودهانه بطبقة مانعة للصدأ.',
        },
        {
          title: 'غياب قفل أو مقبض',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'الباب بدون قفل أو مقبض.',
          recommendation: 'يُنصح بتركيب قفل ومقبض مناسبين.',
        },
        {
          title: 'عدم وجود عتبة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'الباب بدون عتبة تمنع دخول مياه الأمطار والأتربة.',
          recommendation: 'يُنصح بتركيب عتبة مناسبة أسفل الباب.',
        },
        {
          title: 'ميول بالباب (يفتح أو يغلق لحاله)',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'الباب غير مركب على الشاقول، فيتحرك لحاله بدون ملامسة.',
          recommendation: 'يُنصح بضبط الحلق والمفصلات حتى يثبت الباب في مكانه.',
        },
      ],
    },
    {
      component: 'الخزان العلوي ومضخته',
      findings: [
        {
          title: 'غطاء الخزان غير محكم',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'غطاء الخزان لا يغلق بإحكام، ويسمح بدخول الأتربة والحشرات.',
          recommendation: 'يُنصح بتركيب غطاء محكم الإغلاق.',
        },
        {
          title: 'المضخة: تسريب',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تسريب مياه من جسم المضخة أو وصلاتها.',
          recommendation: 'يُنصح بإصلاح التسريب أو استبدال الجزء التالف.',
        },
        {
          title: 'المضخة: عدم تثبيت',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'المضخة غير مثبتة على قاعدة، وتهتز أثناء التشغيل.',
          recommendation: 'يُنصح بتثبيتها على قاعدة مستوية مع فواصل مطاطية.',
        },
        {
          title: 'الخزان غير مثبت على قاعدته',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'الخزان غير مثبت على قاعدة مستوية ومتينة.',
          recommendation: 'يُنصح بتثبيته على قاعدة مستوية وربطه بشكل آمن.',
        },
        {
          title: 'عدم وجود ماسورة تهوية',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'الخزان بدون ماسورة تهوية.',
          recommendation: 'يُنصح بتركيب ماسورة تهوية بفتحة محمية بشبك.',
        },
      ],
    },
    {
      component: 'وحدات التكييف الخارجية',
      findings: [
        {
          title: 'صوت أو اهتزاز',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'الوحدة الخارجية تصدر صوتاً أو اهتزازاً واضحاً أثناء التشغيل.',
          recommendation: 'يُنصح بفحص التثبيت والمروحة من فني تكييف.',
        },
        {
          title: 'الوحدة غير مثبتة أو بدون قاعدة',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'الوحدة موضوعة على السطح مباشرة أو غير مثبتة.',
          recommendation: 'يُنصح بتثبيتها على قاعدة مرتفعة مع فواصل مطاطية.',
        },
        {
          title: 'عزل مواسير الفريون تالف أو مكشوف',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'عزل مواسير الفريون متشقق أو مفقود ومعرض للشمس.',
          recommendation: 'يُنصح باستبدال العزل التالف وتغطيته.',
        },
        {
          title: 'مياه التكييف تصرف على السطح بدون توصيل',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'مياه التكييف تنزل على السطح مباشرة وتؤثر على العزل.',
          recommendation: 'يُنصح بتوصيلها بأقرب صفاية أو مزراب.',
        },
        {
          title: 'صدأ بالقاعدة أو الحامل',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'ظهور صدأ على قاعدة أو حامل الوحدة.',
          recommendation: 'يُنصح بإزالة الصدأ ودهانه بطلاء مانع للصدأ.',
        },
      ],
    },
    {
      component: 'العناصر الخرسانية الظاهرة',
      findings: [
        {
          title: 'حديد تسليح مكشوف أو صدئ',
          section: 'إنشاء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'حديد التسليح ظاهر من الخرسانة وعليه صدأ.',
          recommendation: 'يُنصح بتنظيف الحديد من الصدأ ومعالجته وإعادة الغطاء الخرساني بمادة إصلاح مناسبة.',
        },
        {
          title: 'تعشيش بالخرسانة',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'فراغات وتكتلات حصى ظاهرة في سطح الخرسانة.',
          recommendation: 'يُنصح بتقييم العمق ومعالجته بمادة إصلاح مناسبة.',
        },
        {
          title: 'تشقق أو تقشر بالخرسانة',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تشققات أو تقشر في سطح عنصر خرساني.',
          recommendation: 'يُنصح بتقييم التشقق ومعالجته حسب نوعه.',
        },
        {
          title: 'آثار رطوبة على عنصر خرساني',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'بقع رطوبة أو تزهير على عنصر خرساني.',
          recommendation: 'يُنصح بتحديد مصدر الرطوبة ومعالجته.',
        },
        {
          title: 'ترخيم ظاهر بسقف أو كمرة',
          section: 'إنشاء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'انحناء ظاهر بالعين في سقف أو كمرة.',
          recommendation: 'يُنصح بتقييم العنصر من مهندس إنشائي.',
        },
      ],
    },
    {
      component: 'التمديدات الظاهرة (خارجي)',
      findings: [
        {
          title: 'كيابل مكشوفة غير محمية',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'كيابل كهربائية ظاهرة بدون مواسير حماية.',
          recommendation: 'يُنصح بتمديدها داخل مواسير حماية مناسبة للخارج.',
        },
        {
          title: 'وصلات غير معزولة',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'وصلات أسلاك مكشوفة بدون عزل أو علبة توصيل.',
          recommendation: 'يُنصح بعزلها داخل علب توصيل مغلقة.',
        },
        {
          title: 'تمديدات عشوائية',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تمديدات ممدودة بشكل غير منظم وغير مثبتة.',
          recommendation: 'يُنصح بإعادة تنظيمها وتثبيتها داخل مواسير.',
        },
      ],
    },
    {
      component: 'أرضية السطح',
      findings: [
        {
          title: 'ميول خاطئة وتجمع مياه',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تتجمع المياه في مواقع من السطح بسبب ميول غير صحيحة باتجاه الصفايات.',
          recommendation: 'يُنصح بتعديل الميول باتجاه نقاط التصريف.',
        },
        {
          title: 'تطبيل بالبلاط',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'صوت أجوف عند الطرق على البلاط، يدل على ضعف التصاقه.',
          recommendation: 'يُنصح بفك القطع المطبلة وإعادة تركيبها.',
        },
        {
          title: 'كسر بالبلاط',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'قطع بلاط مكسورة في أرضية السطح، ويمكن أن تتسرب منها المياه للعزل.',
          recommendation: 'يُنصح باستبدال القطع المكسورة.',
        },
        {
          title: 'فواصل الأرضية غير معبأة أو تالفة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'فواصل البلاط مفتوحة أو متآكلة.',
          recommendation: 'يُنصح بإعادة تعبئة الفواصل بمادة مناسبة.',
        },
        {
          title: 'لا يوجد فواصل تمدد',
          section: 'إنشاء',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'أرضية السطح بدون فواصل تمدد.',
          recommendation: 'يُنصح بعمل فواصل تمدد وتعبئتها بمادة مرنة.',
        },
      ],
    },
    {
      component: 'الجدران والدهانات',
      findings: [
        {
          title: 'تشققات شعرية',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'تشققات دقيقة في اللياسة أو الدهان، سطحية ولا تؤثر على الإنشاء.',
          recommendation: 'يُنصح بمعجنتها بمادة مرنة ثم إعادة الدهان.',
        },
        {
          title: 'تشقق إنشائي',
          section: 'إنشاء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'شرخ عريض أو مائل أو ممتد عبر الجدار، قد يدل على حركة في الإنشاء.',
          recommendation: 'يُنصح بتقييمه من مهندس إنشائي قبل الإصلاح.',
        },
        {
          title: 'رطوبة في الجدار',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'جهاز قياس الرطوبة أظهر قراءة مرتفعة في الجدار قرب الوزرة، وهذا يدل على وجود رطوبة أو تزهير.',
          recommendation: 'تحديد مصدر الرطوبة ومعالجته، ثم إصلاح الدهان بعد جفاف الجدار.',
        },
        {
          title: 'عدم استواء (تموج)',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'سطح الجدار غير مستوٍ ويظهر فيه تموج واضح مع الإضاءة.',
          recommendation: 'يُنصح بمعالجة السطح بالمعجون وإعادة الدهان.',
        },
        {
          title: 'تطبيل أو انفصال اللياسة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'صوت أجوف عند الطرق على اللياسة، يدل على انفصالها عن الجدار.',
          recommendation: 'يُنصح بإزالة الجزء المنفصل وإعادة اللياسة.',
        },
        {
          title: 'دهان غير متجانس',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'اختلاف في لون أو لمعة الدهان على نفس السطح.',
          recommendation: 'يُنصح بإعادة دهان السطح بطبقة موحدة.',
        },
        {
          title: 'تقشر الدهان',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'انفصال طبقة الدهان عن السطح.',
          recommendation: 'يُنصح بإزالة الأجزاء المتقشرة ومعالجة السطح ثم إعادة الدهان.',
        },
        {
          title: 'بقع واتساخ',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'بقع أو آثار اتساخ على الجدار.',
          recommendation: 'يُنصح بتنظيفها أو إعادة الدهان.',
        },
        {
          title: 'دهان غير مكتمل',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'أجزاء من الجدار بدون طبقة دهان نهائية.',
          recommendation: 'يُنصح بإكمال الدهان.',
        },
      ],
    },
    {
      component: 'الأسقف',
      findings: [
        {
          title: 'آثار تسرب بالسقف',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'بقع مياه أو تغير لون في السقف، تدل على تسرب من الأعلى.',
          recommendation: 'يُنصح بتحديد مصدر التسرب ومعالجته ثم إصلاح السقف.',
        },
        {
          title: 'تشققات بالسقف',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تشققات في لياسة أو جبس السقف.',
          recommendation: 'يُنصح بتقييم التشقق ومعالجته ثم إعادة الدهان.',
        },
        {
          title: 'عدم استواء',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'السقف غير مستوٍ ويظهر فيه تموج.',
          recommendation: 'يُنصح بمعالجة السطح وإعادة الدهان.',
        },
        {
          title: 'عدم انتظام دهان زاوية الظل',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'خط زاوية الظل بين الجدار والسقف غير مستقيم.',
          recommendation: 'يُنصح بإعادة دهان الزاوية بخط مستقيم.',
        },
        {
          title: 'فتحة الصيانة غير موجودة أو غير مكتملة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'السقف المستعار بدون فتحة للوصول للتمديدات أو الفتحة غير مشطبة.',
          recommendation: 'يُنصح بعمل فتحة صيانة وتشطيبها.',
        },
      ],
    },
    {
      component: 'الأرضيات والوزرات',
      findings: [
        {
          title: 'تطبيل في بلاط الأرضيات',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'يوجد تطبيل في بعض بلاطات الأرضيات، ويظهر صوت أجوف عند الطرق عليها، وهذا يدل على ضعف التصاقها بالطبقة التحتية.',
          recommendation: 'فك البلاطات المطبّلة وإعادة تركيبها بمادة لاصقة مناسبة وتغطية كاملة، ثم إعادة الترويب.',
        },
        {
          title: 'كسر في البلاط',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'توجد كسور في بعض البلاطات. هذه الكسور تؤثر على سلامة سطح البلاط ومظهره، وقد تسمح بتسرب المياه إلى الطبقات التحتية.',
          recommendation: 'إزالة البلاطات المكسورة وتنظيف مواقعها، ثم تركيب بلاطات بديلة مطابقة في المواصفات واللون والمقاس على نفس المنسوب، وإعادة الترويب.',
        },
        {
          title: 'فواصل غير معبأة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'فواصل البلاط مفتوحة أو غير مكتملة التعبئة.',
          recommendation: 'يُنصح بتعبئة الفواصل بالكامل.',
        },
        {
          title: 'اختلاف درجة اللون',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'تفاوت في لون قطع البلاط بسبب اختلاف التشغيلة.',
          recommendation: 'يُنصح باستبدال القطع المختلفة إن توفر نفس اللون.',
        },
        {
          title: 'وزرة مفصولة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'الوزرة منفصلة عن الجدار.',
          recommendation: 'يُنصح بإعادة لصقها.',
        },
        {
          title: 'وزرة مكسورة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'قطع وزرة مكسورة.',
          recommendation: 'يُنصح باستبدال القطع المكسورة.',
        },
        {
          title: 'وزرة غير مكتملة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'أجزاء من الوزرة غير مركبة أو غير مشطبة.',
          recommendation: 'يُنصح بإكمال تركيب الوزرة.',
        },
        {
          title: 'غياب الوزرة بمنطقة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'منطقة بدون وزرة.',
          recommendation: 'يُنصح بتركيب وزرة مطابقة.',
        },
      ],
    },
    {
      component: 'الأبواب',
      findings: [
        {
          title: 'ارتطام لسان قفل الباب بالصفيحة المقابلة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'لسان قفل الباب يرتطم بالصفيحة المقابلة في الإطار، وهذا يُصعّب الإغلاق ويتطلب دفعاً إضافياً للباب.',
          recommendation: 'ضبط موضع الصفيحة المقابلة أو الباب بحيث يدخل اللسان بسلاسة ويُغلق الباب بإحكام.',
        },
        {
          title: 'احتكاك بالأرضية',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'الباب يحتك بالأرضية أثناء الفتح.',
          recommendation: 'يُنصح بضبط المفصلات أو قص أسفل الباب.',
        },
        {
          title: 'تلف أو انتفاخ بالباب',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'انتفاخ أو تلف في سطح الباب، غالباً بسبب الرطوبة.',
          recommendation: 'يُنصح بإصلاح الباب أو استبداله.',
        },
        {
          title: 'غياب المصد',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'الباب بدون مصد يحمي الجدار.',
          recommendation: 'يُنصح بتركيب مصد.',
        },
        {
          title: 'غياب قفل أو مقبض',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'الباب بدون قفل أو مقبض.',
          recommendation: 'يُنصح بتركيب قفل ومقبض.',
        },
        {
          title: 'فراغ بين الحلق والجدار',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'فراغ ظاهر بين حلق الباب والجدار.',
          recommendation: 'يُنصح بتعبئة الفراغ وتشطيبه.',
        },
        {
          title: 'ميول في الباب',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'يوجد ميول في الباب، فيتحرك تلقائياً بالفتح أو الإغلاق دون تأثير خارجي.',
          recommendation: 'ضبط استقامة الباب ومفصلاته بحيث يثبت في أي وضع يُترك عليه.',
        },
        {
          title: 'منزلق: صعوبة بالانزلاق',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'الباب المنزلق يحتاج قوة لتحريكه أو يتوقف أثناء الحركة.',
          recommendation: 'يُنصح بتنظيف المسار وضبط العجلات.',
        },
        {
          title: 'منزلق: عجلات أو مسار تالف',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'عجلات أو مسار الباب المنزلق تالفة.',
          recommendation: 'يُنصح باستبدال العجلات أو إصلاح المسار.',
        },
        {
          title: 'منزلق: تسرب هواء أو مياه',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تسرب هواء أو مياه من حول الباب المنزلق.',
          recommendation: 'يُنصح باستبدال الجلدات وإعادة السيليكون.',
        },
        {
          title: 'زجاج مشروخ أو غير آمن',
          section: 'تشطيبات',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'زجاج الباب مشروخ أو من نوع غير آمن.',
          recommendation: 'يُنصح باستبداله بزجاج آمن.',
        },
        {
          title: 'اهتزاز في مقبض الباب',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'مقبض الباب غير ثابت ويهتز عند الاستخدام.',
          recommendation: 'إعادة تثبيت المقبض وإحكام براغيه، أو استبداله إذا كان تالفاً.',
        },
      ],
    },
    {
      component: 'النوافذ والجلسات',
      findings: [
        {
          title: 'تسرب هواء أو غبار',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'دخول هواء أو غبار من حول النافذة وهي مغلقة.',
          recommendation: 'يُنصح باستبدال الجلدات وضبط الإغلاق.',
        },
        {
          title: 'صعوبة بالفتح',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'النافذة تحتاج قوة لفتحها أو إغلاقها.',
          recommendation: 'يُنصح بتنظيف المسار وضبط العجلات أو المفصلات.',
        },
        {
          title: 'سيليكون تالف',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'السيليكون حول النافذة متشقق أو منفصل.',
          recommendation: 'يُنصح بإزالته وإعادة السيليكون.',
        },
        {
          title: 'تسرب مياه حول النافذة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'آثار مياه على الجدار أو الجلسة حول النافذة.',
          recommendation: 'يُنصح بمعالجة الإحكام حول النافذة واختبارها بالماء.',
        },
        {
          title: 'زجاج مكسور أو مشروخ',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'زجاج النافذة مكسور أو مشروخ.',
          recommendation: 'يُنصح باستبدال الزجاج.',
        },
        {
          title: 'عدم تركيب شبك النوافذ',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'النوافذ غير مزودة بشبك الحماية من الحشرات.',
          recommendation: 'تركيب شبك مناسب لقطاع النوافذ، وإحكام تثبيته.',
        },
        {
          title: 'ميول الجلسة للداخل',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'ميول جلسة النافذة الخارجية باتجاه الداخل، فتدخل المياه.',
          recommendation: 'يُنصح بتعديل ميول الجلسة للخارج.',
        },
        {
          title: 'بقايا دهان على إطار النافذة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'توجد بقايا دهان على إطار النافذة من الخارج.',
          recommendation: 'إزالة بقايا الدهان وتنظيف الإطار دون الإضرار بسطحه.',
        },
        {
          title: 'تعذّر إقفال النوافذ لعدم وجود لسان القفل',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'النوافذ لا يمكن إقفالها، لعدم تركيب لسان القفل في ضلفة النافذة.',
          recommendation: 'تركيب لسان القفل المناسب لنوع قطاع النافذة في الضلفة، ومحاذاته مع القطعة المستقبلة في الإطار، والتحقق من إحكام الإقفال.',
        },
        {
          title: 'تعذّر فتح قفل النافذة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'قفل النافذة لا يتحرر عند الضغط على زر القفل، ولا يمكن فتح النافذة.',
          recommendation: 'إصلاح آلية القفل، أو استبدال القفل إذا كان تالفاً.',
        },
      ],
    },
    {
      component: 'الأفياش والمفاتيح',
      findings: [
        {
          title: 'فيش أو مفتاح غير مثبت',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'الفيش أو المفتاح غير ثابت في الجدار.',
          recommendation: 'يُنصح بتثبيته في علبته.',
        },
        {
          title: 'استجابة متقطعة لمفتاح الإنارة',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'يوجد خلل في مفتاح الإنارة، إذ لا يؤدي التشغيل إلى إضاءة وحدة الإنارة في جميع المحاولات، وهذا يدل على ضعف في التلامس الداخلي للمفتاح أو في إحكام التوصيلات.',
          recommendation: 'فحص المفتاح والتحقق من إحكام أطراف التوصيل، واستبدال المفتاح في حال ثبوت عطله.',
        },
        {
          title: 'غطاء مكسور',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'غطاء الفيش أو المفتاح مكسور.',
          recommendation: 'يُنصح باستبدال الغطاء.',
        },
        {
          title: 'قريب من مصدر مياه',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'الفيش أو المفتاح قريب من مغسلة أو مصدر مياه بدون حماية.',
          recommendation: 'يُنصح بنقله لمسافة آمنة أو تركيب غطاء مقاوم للمياه.',
        },
        {
          title: 'غياب أرضي',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'الفيش بدون توصيل أرضي، وهذا يرفع خطر الصعق.',
          recommendation: 'يُنصح بتوصيل الأرضي بواسطة كهربائي مرخص.',
        },
        {
          title: 'قطبية الفيش معكوسة',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'توصيل الطرف الحار والمحايد معكوس في الفيش.',
          recommendation: 'يُنصح بتصحيح التوصيل.',
        },
        {
          title: 'توصيل المفتاح معكوس',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'المفتاح موصّل بشكل معكوس، فيعمل بعكس وضع التشغيل والإطفاء المعتاد، وهذا يسبب لبساً عند الاستخدام.',
          recommendation: 'إعادة توصيل المفتاح أو تركيبه في الاتجاه الصحيح، بحيث يتوافق وضع التشغيل والإطفاء مع باقي مفاتيح المبنى.',
        },
        {
          title: 'بقايا دهان على مفتاح الإنارة',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'توجد بقايا دهان على غطاء مفتاح الإنارة.',
          recommendation: 'إزالة بقايا الدهان وتنظيف الغطاء دون الإضرار به، أو استبداله إذا تعذّر تنظيفه.',
        },
      ],
    },
    {
      component: 'الإنارة',
      findings: [
        {
          title: 'إنارة لا تعمل',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'وحدة الإنارة لا تضيء عند التشغيل.',
          recommendation: 'يُنصح بفحص اللمبة والتوصيل.',
        },
        {
          title: 'أسلاك مكشوفة',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'أسلاك كهربائية مكشوفة عند نقطة الإنارة.',
          recommendation: 'يُنصح بعزلها وتغطيتها.',
        },
        {
          title: 'وحدة إنارة غير مثبتة',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'وحدة الإنارة غير مثبتة جيداً.',
          recommendation: 'يُنصح بتثبيتها بشكل محكم.',
        },
        {
          title: 'وميض بالإنارة',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'الإنارة ترمش أثناء التشغيل.',
          recommendation: 'يُنصح بفحص اللمبة والمحول.',
        },
        {
          title: 'غياب إنارة بمنطقة',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'منطقة بدون إنارة كافية.',
          recommendation: 'يُنصح بإضافة نقطة إنارة.',
        },
        {
          title: 'آثار دهان على وحدة الإنارة',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'بقع دهان على وحدة الإنارة.',
          recommendation: 'يُنصح بتنظيفها أو استبدال الغطاء.',
        },
      ],
    },
    {
      component: 'التكييف',
      findings: [
        {
          title: 'ضعف في أداء وحدة التكييف',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'تدفق الهواء الخارج من وحدة التكييف ضعيف، والوحدة لا توفر تبريداً كافياً للمساحة التي تخدمها.',
          recommendation: 'فحص وحدة التكييف من قِبل فني مختص ومعالجة سبب ضعف الأداء.',
        },
        {
          title: 'صوت أو اهتزاز',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'الوحدة تصدر صوتاً أو اهتزازاً واضحاً.',
          recommendation: 'يُنصح بفحص التثبيت والمروحة.',
        },
        {
          title: 'عزل مواسير الفريون تالف أو مكشوف',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'عزل مواسير الفريون متشقق أو مفقود.',
          recommendation: 'يُنصح باستبدال العزل التالف.',
        },
        {
          title: 'تسرب مياه التكييف',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'مياه تنزل من الوحدة الداخلية على الجدار أو الأرض.',
          recommendation: 'يُنصح بتنظيف خط التصريف وضبط ميوله.',
        },
        {
          title: 'فراغ بين الوحدة والجدار',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'فراغ مفتوح بين الوحدة أو فتحة المواسير والجدار.',
          recommendation: 'يُنصح بسد الفراغ وتشطيبه.',
        },
      ],
    },
    {
      component: 'التمديدات والتيار الخفيف',
      findings: [
        {
          title: 'كيابل مكشوفة غير محمية',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'كيابل ظاهرة على الجدار بدون مواسير أو مجاري حماية.',
          recommendation: 'يُنصح بتمديدها داخل مواسير أو مجاري.',
        },
        {
          title: 'وصلات غير معزولة',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'وصلات أسلاك مكشوفة بدون عزل أو علبة توصيل.',
          recommendation: 'يُنصح بعزلها داخل علب توصيل مغلقة.',
        },
        {
          title: 'تمديدات عشوائية',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'تمديدات غير منظمة على الجدران أو الأسقف.',
          recommendation: 'يُنصح بإعادة تنظيمها.',
        },
        {
          title: 'مخرج تلفزيون أو شبكة غير مثبت أو مفقود',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'مخرج التلفزيون أو الشبكة غير مثبت أو غير موجود.',
          recommendation: 'يُنصح بتركيبه وتثبيته.',
        },
        {
          title: 'كيبل التلفزيون غير مسحوب',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'كيبل التلفزيون (تيار خفيف) لم يُسحب داخل التمديدات حتى الآن.',
          recommendation: 'سحب كيبل التلفزيون وتوصيله بالمقبس، والتأكد من عمله.',
        },
      ],
    },
    {
      component: 'الدرابزين',
      findings: [
        {
          title: 'درابزين غير آمن',
          section: 'تشطيبات',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'الدرابزين يتحرك أو غير مثبت جيداً.',
          recommendation: 'يُنصح بتثبيته بشكل آمن.',
        },
        {
          title: 'ارتفاع الدرابزين غير كافٍ',
          section: 'تشطيبات',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'ارتفاع الدرابزين أقل من الحد الآمن لمنع السقوط.',
          recommendation: 'يُنصح برفعه للارتفاع الآمن.',
        },
        {
          title: 'فتحات واسعة بالدرابزين',
          section: 'تشطيبات',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'المسافة بين قوائم الدرابزين واسعة وتسمح بمرور طفل.',
          recommendation: 'يُنصح بتضييق الفتحات بإضافة قوائم.',
        },
        {
          title: 'صدأ بالدرابزين',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'ظهور صدأ على الدرابزين.',
          recommendation: 'يُنصح بإزالة الصدأ ودهانه بطبقة مانعة للصدأ.',
        },
      ],
    },
    {
      component: 'الباب الرئيسي',
      findings: [
        {
          title: 'لا يغلق بإحكام',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'الباب الرئيسي لا ينطبق على الحلق بالكامل.',
          recommendation: 'يُنصح بضبط المفصلات والقفل.',
        },
        {
          title: 'قفل لا يعمل',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'قفل الباب الرئيسي لا يقفل أو يعلق.',
          recommendation: 'يُنصح بإصلاح القفل أو استبداله.',
        },
        {
          title: 'صدأ أو تلف أو انتفاخ بالباب',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'صدأ أو تلف أو انتفاخ في سطح الباب.',
          recommendation: 'يُنصح بإصلاح السطح أو استبدال الجزء التالف.',
        },
        {
          title: 'ميول بالباب (يفتح أو يغلق لحاله)',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'الباب غير مركب على الشاقول، فيتحرك لحاله بدون ملامسة.',
          recommendation: 'يُنصح بضبط الحلق والمفصلات حتى يثبت الباب في مكانه.',
        },
        {
          title: 'فراغ بين الحلق والجدار',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'فراغ ظاهر بين حلق الباب والجدار.',
          recommendation: 'يُنصح بتعبئة الفراغ وتشطيبه.',
        },
        {
          title: 'عدم وجود عتبة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'الباب بدون عتبة تمنع دخول المياه والأتربة.',
          recommendation: 'يُنصح بتركيب عتبة مناسبة.',
        },
        {
          title: 'عدم تركيب الجلدة أسفل الباب',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'الباب بدون جلدة سفلية تمنع دخول الغبار والهواء والحشرات.',
          recommendation: 'يُنصح بتركيب جلدة مطاطية أسفل الباب.',
        },
        {
          title: 'غياب المصد',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'الباب بدون مصد يحمي الجدار.',
          recommendation: 'يُنصح بتركيب مصد.',
        },
      ],
    },
    {
      component: 'الدرج',
      findings: [
        {
          title: 'تفاوت ارتفاع القوائم',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'ارتفاع درجات الدرج غير متساوٍ، مما يسبب التعثر.',
          recommendation: 'يُنصح بتوحيد ارتفاع الدرجات.',
        },
        {
          title: 'أبعاد الدرجة خارج الحدود',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'عرض أو ارتفاع الدرجة خارج الأبعاد المريحة والآمنة.',
          recommendation: 'يُنصح بتقييم الدرج وتعديله إن أمكن.',
        },
        {
          title: 'غياب المقبض أو الدرابزين على جانب الدرج',
          section: 'تشطيبات',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'الدرج بدون مقبض أو درابزين على الجانب المفتوح.',
          recommendation: 'يُنصح بتركيب درابزين أو مقبض.',
        },
        {
          title: 'خلوص رأسي غير كافٍ فوق الدرج',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'المسافة بين الدرجة والسقف فوقها منخفضة، وقد يصطدم الرأس.',
          recommendation: 'يُنصح بتقييم الوضع ووضع علامة تحذيرية إن تعذر التعديل.',
        },
        {
          title: 'أنف الدرجة تالف أو زلق',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'حافة الدرجة مكسورة أو ملساء وزلقة.',
          recommendation: 'يُنصح بإصلاح الحافة أو تركيب شريط مانع للانزلاق.',
        },
      ],
    },
    {
      component: 'لوحة التوزيع والقواطع',
      findings: [
        {
          title: 'لوحة غير مغطاة أو فيها فراغات مفتوحة',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'اللوحة بدون غطاء أو فيها فتحات تكشف الأجزاء المكهربة.',
          recommendation: 'يُنصح بتركيب الغطاء وسد الفتحات.',
        },
        {
          title: 'قاطع بدون تسمية',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'القواطع بدون تسمية توضح الدوائر.',
          recommendation: 'يُنصح بتسمية كل قاطع حسب دائرته.',
        },
        {
          title: 'توصيلات عشوائية',
          section: 'كهرباء',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'الأسلاك والتوصيلات داخل اللوحة غير منظمة ومتشابكة.',
          recommendation: 'يُنصح بإعادة ترتيبها بواسطة كهربائي مرخص.',
        },
        {
          title: 'غياب القاطع الرئيسي',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'اللوحة بدون قاطع رئيسي يفصل التغذية.',
          recommendation: 'يُنصح بتركيب قاطع رئيسي مناسب.',
        },
        {
          title: 'آثار احتراق أو تغير لون',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'آثار احتراق أو اسوداد على القواطع أو الأسلاك.',
          recommendation: 'يُنصح بفحص اللوحة فوراً واستبدال التالف.',
        },
        {
          title: 'غياب RCD أو لا يفصل',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'لا يوجد قاطع تسرب أرضي، أو موجود ولا يفصل عند الاختبار.',
          recommendation: 'يُنصح بتركيب قاطع تسرب واختباره.',
        },
        {
          title: 'لا يوجد تأريض',
          section: 'كهرباء',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'اللوحة بدون توصيل تأريض.',
          recommendation: 'يُنصح بعمل التأريض واختباره بواسطة كهربائي مرخص.',
        },
        {
          title: 'عدم توحيد نوع القواطع',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'القواطع في اللوحة من ماركات أو أنواع مختلفة.',
          recommendation: 'يُنصح بتوحيدها بنوع واحد معتمد.',
        },
      ],
    },
    {
      component: 'الإنتركم (الشاشة الداخلية)',
      findings: [
        {
          title: 'الإنتركم لا يعمل',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'الشاشة الداخلية لا تعمل.',
          recommendation: 'يُنصح بفحصها والتوصيل من مختص.',
        },
        {
          title: 'الصوت أو الصورة لا تعمل',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'الشاشة تعمل لكن بدون صوت أو صورة.',
          recommendation: 'يُنصح بفحص الكاميرا والتوصيل.',
        },
        {
          title: 'فتح الباب عن بعد لا يعمل',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'زر فتح الباب في الشاشة لا يفتح الباب.',
          recommendation: 'يُنصح بفحص القفل الكهربائي والتوصيل.',
        },
        {
          title: 'الشاشة غير مثبتة',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'الشاشة غير مثبتة جيداً بالجدار.',
          recommendation: 'يُنصح بتثبيتها بشكل محكم.',
        },
      ],
    },
    {
      component: 'البلاط (أرضيات وجدران)',
      findings: [
        {
          title: 'تطبيل',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'صوت أجوف عند الطرق على البلاط، يدل على ضعف التصاقه.',
          recommendation: 'يُنصح بفك القطع المطبلة وإعادة تركيبها.',
        },
        {
          title: 'كسر',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'قطع بلاط مكسورة أو مشروخة، ويمكن أن تتسرب منها المياه.',
          recommendation: 'يُنصح باستبدال القطع المكسورة.',
        },
        {
          title: 'فراغات في الفاصل بين الجدار والأرضية أسفل المغسلة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'توجد فراغات غير معالجة في الفاصل بين بلاط الجدار وبلاط الأرضية أسفل المغسلة.',
          recommendation: 'تعبئة الفراغات بالترويب أو بسيليكون مانع للتسرب ومقاوم للرطوبة، والتأكد من إحكامها.',
        },
        {
          title: 'اختلاف درجة اللون',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'تفاوت في لون قطع البلاط.',
          recommendation: 'يُنصح باستبدال القطع المختلفة إن توفر نفس اللون.',
        },
        {
          title: 'ملاحظات ميول أرضيات دورات المياه',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'توجد ملاحظات في ميول أرضيات دورات المياه، تؤدي إلى تجمّع كميات محدودة من المياه في بعض المواضع.',
          recommendation: 'متابعة تصريف المياه في المواضع المذكورة أثناء الاستخدام، ومعالجة الميول في حال استمرار تجمّع المياه.',
        },
        {
          title: 'عدم استواء بلاط الجدران',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'بلاط الجدران فيه بروز أو اختلاف مناسيب بين القطع.',
          recommendation: 'يُنصح بإعادة تركيب القطع غير المستوية.',
        },
      ],
    },
    {
      component: 'التغذية والمحابس',
      findings: [
        {
          title: 'ضعف ضغط المياه',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'تدفق المياه ضعيف عند فتح الخلاطات.',
          recommendation: 'يُنصح بفحص المضخة والمحابس والفلاتر.',
        },
        {
          title: 'محبس لا يعمل أو يسرب',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'المحبس لا يقفل بالكامل أو يسرب مياه.',
          recommendation: 'يُنصح بإصلاحه أو استبداله.',
        },
        {
          title: 'غياب محبس',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'نقطة أو دورة بدون محبس مستقل.',
          recommendation: 'يُنصح بتركيب محبس مستقل.',
        },
      ],
    },
    {
      component: 'المغسلة وخلاطها',
      findings: [
        {
          title: 'تسريب أسفل المغسلة',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تسريب مياه من وصلات التصريف أو التغذية أسفل المغسلة.',
          recommendation: 'يُنصح بإحكام الوصلات أو استبدالها.',
        },
        {
          title: 'تصريف بطيء',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'المياه تتصرف ببطء من المغسلة.',
          recommendation: 'يُنصح بتنظيف خط التصريف.',
        },
        {
          title: 'سيليكون تالف أو غير موجود',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'السيليكون بين المغسلة والجدار أو الرخام متشقق أو مفقود.',
          recommendation: 'يُنصح بإعادة السيليكون.',
        },
        {
          title: 'خلاط غير مثبت',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'الخلاط يتحرك في مكانه.',
          recommendation: 'يُنصح بتثبيته.',
        },
        {
          title: 'تسريب من الخلاط',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تسريب مياه من جسم الخلاط أو قاعدته.',
          recommendation: 'يُنصح بإصلاحه أو استبداله.',
        },
        {
          title: 'توصيل ساخن وبارد معكوس',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'جهة الماء الحار والبارد في الخلاط معكوسة.',
          recommendation: 'يُنصح بتصحيح التوصيل.',
        },
        {
          title: 'مياه ساخنة لا تصل',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'لا تصل مياه ساخنة للخلاط.',
          recommendation: 'يُنصح بفحص السخان وخط الماء الحار.',
        },
      ],
    },
    {
      component: 'المرحاض والشطاف',
      findings: [
        {
          title: 'تغيّر في لون الترويب بجوار قاعدة المرحاض',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'يوجد تغيّر في لون الترويب بجوار قاعدة المرحاض، وقد يدل على وجود تسريب.',
          recommendation: 'إحكام قاعدة المرحاض ووصلة الصرف ومعالجة أي تسريب، ثم إعادة الترويب في الموضع بلون مطابق.',
        },
        {
          title: 'خلل في أحد أزرار سيفون المرحاض',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'سيفون المرحاض مزود بزرين، أحدهما ينضغط بشكل طبيعي، والآخر لا ينضغط إلى الأسفل.',
          recommendation: 'إصلاح آلية الزر المعطل أو استبدالها، بحيث يعمل الزران بشكل سليم.',
        },
        {
          title: 'ضعف الطرد',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'طرد المرحاض ضعيف ولا ينظف بالكامل.',
          recommendation: 'يُنصح بضبط منسوب الخزان وفحص التصريف.',
        },
        {
          title: 'سيليكون غير مكتمل',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'السيليكون حول قاعدة المرحاض غير مكتمل.',
          recommendation: 'يُنصح بإكمال السيليكون.',
        },
        {
          title: 'مقعد أو غطاء مكسور',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'مقعد أو غطاء المرحاض مكسور.',
          recommendation: 'يُنصح باستبداله.',
        },
        {
          title: 'تسريب في وصلة خرطوم الشطاف',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'يوجد تسريب للمياه عند وصلة خرطوم الشطاف مع يد الشطاف.',
          recommendation: 'إعادة إحكام الوصلة واستبدال الجلبة، أو استبدال الخرطوم إذا كان تالفاً.',
        },
        {
          title: 'شطاف لا يعمل',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'الشطاف لا يعطي مياه.',
          recommendation: 'يُنصح بفحص المحبس والشطاف.',
        },
        {
          title: 'ضعف في تثبيت حامل الشطاف',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'حامل الشطاف غير مثبت جيداً في موضعه.',
          recommendation: 'إعادة تثبيت الحامل بإحكام، أو استبداله إذا كان تالفاً.',
        },
      ],
    },
    {
      component: 'الدش وحوض الاستحمام',
      findings: [
        {
          title: 'تسريب من خلاط الدش',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تسريب مياه من خلاط الدش أو قاعدته.',
          recommendation: 'يُنصح بإصلاحه أو استبداله.',
        },
        {
          title: 'ضعف تصريف الدش',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'المياه تتجمع في منطقة الدش وتتصرف ببطء.',
          recommendation: 'يُنصح بتنظيف الصفاية وخط التصريف.',
        },
        {
          title: 'زجاج الدش غير مثبت',
          section: 'سباكة',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'زجاج الدش يتحرك أو غير مثبت جيداً.',
          recommendation: 'يُنصح بتثبيته بشكل آمن.',
        },
        {
          title: 'ميل أرضية الدش غير كافٍ',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'ميول أرضية الدش لا توجّه المياه للصفاية.',
          recommendation: 'يُنصح بتعديل الميول.',
        },
        {
          title: 'عدم انتظام اتجاهات خروج المياه من رأس الدش',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'اتجاهات خروج المياه من فتحات رأس الدش غير منتظمة.',
          recommendation: 'تنظيف فتحات رأس الدش، أو استبداله إذا استمر عدم الانتظام.',
        },
        {
          title: 'تسريب مياه من خلف زجاج الدش (الشاور قلاس)',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'المياه تخرج من تحت أو خلف زجاج الدش لخارج منطقة الاستحمام.',
          recommendation: 'يُنصح بإعادة السيليكون وضبط تركيب الزجاج.',
        },
      ],
    },
    {
      component: 'الصفايات',
      findings: [
        {
          title: 'تصريف بطيء',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'المياه تتصرف ببطء من الصفاية.',
          recommendation: 'يُنصح بتنظيف الصفاية وخط التصريف.',
        },
        {
          title: 'ميول خاطئة باتجاه الصفاية',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'الأرضية لا تميل باتجاه الصفاية.',
          recommendation: 'يُنصح بتعديل الميول.',
        },
        {
          title: 'غياب غطاء الصفاية',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'الصفاية بدون غطاء.',
          recommendation: 'يُنصح بتركيب غطاء.',
        },
        {
          title: 'رائحة صرف',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'انبعاث رائحة صرف من الصفاية.',
          recommendation: 'يُنصح بفحص الكوع المانع للروائح.',
        },
        {
          title: 'صدأ في صفايات دورات المياه',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'صفايات أرضيات دورات المياه يظهر عليها صدأ حول فتحة الغطاء وعلى الإطار، وهذا يؤثر على مظهرها ويُضعف المعدن مع الوقت.',
          recommendation: 'استبدال الصفايات المتأثرة بصفايات من الستانلس ستيل المقاوم للصدأ، وإحكام تركيبها مع البلاط المحيط.',
        },
      ],
    },
    {
      component: 'السخان',
      findings: [
        {
          title: 'سخان بدون صمام أمان',
          section: 'سباكة',
          actionType: 'طارئ',
          findingType: 'نقص',
          description: 'السخان بدون صمام تخفيف الضغط والحرارة.',
          recommendation: 'يُنصح بتركيب صمام أمان.',
        },
        {
          title: 'تسريب من السخان',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تسريب مياه من جسم السخان أو وصلاته.',
          recommendation: 'يُنصح بفحص السخان وإصلاحه.',
        },
        {
          title: 'سخان لا يعمل',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'السخان لا يسخن المياه.',
          recommendation: 'يُنصح بفحص العنصر والتوصيل الكهربائي.',
        },
        {
          title: 'سخان غير مثبت',
          section: 'سباكة',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'السخان غير مثبت جيداً بالجدار.',
          recommendation: 'يُنصح بتثبيته بحوامل مناسبة لوزنه.',
        },
        {
          title: 'صمام تخفيف يسرب',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'صمام التخفيف يسرب مياه باستمرار.',
          recommendation: 'يُنصح بفحصه واستبداله.',
        },
        {
          title: 'غياب وعاء تصريف أسفل السخان',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'السخان بدون وعاء يجمع المياه عند التسريب.',
          recommendation: 'يُنصح بتركيب وعاء موصل بالتصريف.',
        },
      ],
    },
    {
      component: 'الشفاط',
      findings: [
        {
          title: 'شفاط لا يعمل',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'الشفاط لا يعمل عند التشغيل.',
          recommendation: 'يُنصح بفحصه وإصلاحه.',
        },
        {
          title: 'غياب شفاط',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'الدورة أو المطبخ بدون شفاط.',
          recommendation: 'يُنصح بتركيب شفاط مناسب.',
        },
        {
          title: 'شفاط بدون مخرج للخارج',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'الشفاط لا يطرد الهواء للخارج.',
          recommendation: 'يُنصح بتوصيله بمخرج خارجي.',
        },
        {
          title: 'صدور ضوضاء من مروحة الشفط',
          section: 'كهرباء',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'تصدر مروحة الشفط ضوضاء غير طبيعية أثناء التشغيل.',
          recommendation: 'إصلاح مروحة الشفط أو استبدالها، بحيث تعمل بصوت طبيعي.',
        },
      ],
    },
    {
      component: 'رخام المطبخ',
      findings: [
        {
          title: 'كسر في رخام المطبخ أعلى مقبس الطباخ',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'يوجد كسر في رخام الجدار عند الحد العلوي لمقبس الطباخ، وهو ظاهر خارج حدود غطاء المقبس.',
          recommendation: 'معالجة موضع الكسر بمعجون رخام مطابق للون، أو تعديل فتحة المقبس بحيث يغطيها الغطاء بالكامل.',
        },
        {
          title: 'سيليكون تالف',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'السيليكون بين الرخام والجدار أو المغسلة متشقق أو مفقود.',
          recommendation: 'يُنصح بإعادة السيليكون.',
        },
        {
          title: 'فواصل غير معبأة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'فواصل الرخام مفتوحة.',
          recommendation: 'يُنصح بتعبئتها بمادة مناسبة.',
        },
      ],
    },
    {
      component: 'دواليب المطبخ',
      findings: [
        {
          title: 'باب أو درج غير مضبوط',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'باب أو درج الدولاب مائل أو لا يغلق بالكامل.',
          recommendation: 'يُنصح بضبط المفصلات أو المسارات.',
        },
        {
          title: 'انتفاخ من الرطوبة',
          section: 'تشطيبات',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'انتفاخ في خشب الدولاب، غالباً أسفل المغسلة.',
          recommendation: 'يُنصح بمعالجة مصدر الرطوبة واستبدال الجزء التالف.',
        },
        {
          title: 'مفصلات أو مقابض تالفة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'مفصلات أو مقابض مكسورة أو مفكوكة.',
          recommendation: 'يُنصح باستبدالها.',
        },
        {
          title: 'فراغ بين دولاب المطبخ والجدار',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'يوجد فراغ غير معالج بين جانب دولاب المطبخ والجدار المجاور، ويظهر من داخل الدولاب. هذا الفراغ يؤثر على جودة التشطيب، وقد يسمح بتجمع الأتربة والحشرات.',
          recommendation: 'إغلاق الفراغ بقطعة إنهاء مطابقة لخامة الدولاب ولونها، وإحكام تثبيتها على كامل امتداد الفراغ.',
        },
        {
          title: 'دولاب غير مثبت',
          section: 'تشطيبات',
          actionType: 'طارئ',
          findingType: 'عيب',
          description: 'الدولاب العلوي أو السفلي غير مثبت جيداً.',
          recommendation: 'يُنصح بتثبيته بالجدار بشكل آمن.',
        },
        {
          title: 'سيليكون تالف حول المغسلة',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'عيب',
          description: 'السيليكون حول مغسلة المطبخ متشقق أو مفقود.',
          recommendation: 'يُنصح بإعادة السيليكون.',
        },
        {
          title: 'خلل في آلية الإغلاق الهادئ لباب دولاب المطبخ',
          section: 'تشطيبات',
          actionType: 'تكميلي',
          findingType: 'خلل',
          description: 'آلية الإغلاق الهادئ لباب دولاب المطبخ لا تعمل بالشكل المطلوب، فيُغلق الباب بسرعة دون تهدئة.',
          recommendation: 'ضبط آلية الإغلاق الهادئ في المفصلة، أو استبدالها إذا كانت تالفة.',
        },
      ],
    },
    {
      component: 'نقطة الغسالة',
      findings: [
        {
          title: 'غياب نقطة تغذية أو تصريف للغسالة',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'نقص',
          description: 'لا توجد نقطة تغذية أو تصريف مخصصة للغسالة.',
          recommendation: 'يُنصح بتركيب نقطة تغذية بمحبس ونقطة تصريف.',
        },
        {
          title: 'تسريب من نقطة الغسالة',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'عيب',
          description: 'تسريب مياه من نقطة التغذية أو التصريف.',
          recommendation: 'يُنصح بإصلاح الوصلة أو استبدالها.',
        },
        {
          title: 'تصريف بطيء أو ارتداد مياه',
          section: 'سباكة',
          actionType: 'لازم',
          findingType: 'خلل',
          description: 'تصريف الغسالة بطيء أو المياه ترتد.',
          recommendation: 'يُنصح بتنظيف خط التصريف.',
        },
        {
          title: 'غياب محبس الغسالة',
          section: 'سباكة',
          actionType: 'تكميلي',
          findingType: 'نقص',
          description: 'نقطة الغسالة بدون محبس مستقل.',
          recommendation: 'يُنصح بتركيب محبس مستقل.',
        },
      ],
    },
  ],
};

export function countLibraryFindings(library: NotesLibraryData): number {
  return library.components.reduce((sum, c) => sum + c.findings.length, 0);
}

export function normalizeLoadedLibrary(raw: unknown): NotesLibraryData {
  if (!raw || typeof raw !== 'object') return DEFAULT_NOTES_LIBRARY_V5;
  const obj = raw as Partial<NotesLibraryData>;
  if (!Array.isArray(obj.spaceTypes) || !Array.isArray(obj.components) || obj.components.length === 0) {
    return DEFAULT_NOTES_LIBRARY_V5;
  }
  const spaceTypes = obj.spaceTypes
    .filter((s) => s && typeof s.type === 'string' && Array.isArray(s.components))
    .map((s) => ({
      type: s.type as SpaceType,
      components: s.components
        .map((c) => String(c).trim())
        .filter((c) => isValidComponentName(c)),
    }));

  const components: LibraryComponentEntry[] = obj.components
    .filter((c) => c && isValidComponentName(c.component) && Array.isArray(c.findings))
    .map((c) => ({
      component: String(c.component).trim(),
      findings: c.findings
        .filter((f) => f && typeof f.title === 'string' && f.title.trim())
        .map((f) => ({
          title: String(f.title).trim(),
          ...(typeof f.shortTitle === 'string' && f.shortTitle.trim()
            ? { shortTitle: f.shortTitle.trim() }
            : {}),
          section: normalizeSection(f.section),
          actionType: normalizeActionType(f.actionType),
          findingType: normalizeFindingType(f.findingType),
          description: String(f.description || '').trim(),
          recommendation: String(f.recommendation || '').trim(),
          reference: f.reference ? String(f.reference).trim() : '',
        })),
    }))
    .filter((c) => isValidComponentName(c.component) && c.findings.length > 0);

  if (spaceTypes.length === 0 || components.length === 0) {
    return DEFAULT_NOTES_LIBRARY_V5;
  }

  return {
    about: obj.about || DEFAULT_NOTES_LIBRARY_V5.about,
    version: obj.version || 'v5',
    spaceTypes,
    components,
    updatedAt: obj.updatedAt || null,
    updatedBy: obj.updatedBy || '',
  };
}

/**
 * Library updates shipped in code that must also reach the library saved by the
 * admin in Firestore (platformSettings/notes_library), without wiping admin edits.
 * Each batch is applied once: when the admin saves the library, every batch id is
 * recorded in `appliedUpdates`, so a note the admin later deletes does not come back.
 * - `replaces`: swap the finding with that title (only if it is still there unchanged).
 * - no `replaces`: add the finding if the component does not already have that title.
 * The finding text itself is taken from DEFAULT_NOTES_LIBRARY_V5.
 */
export interface LibraryUpdateOp {
  component: string;
  title: string;
  replaces?: string;
}

export const LIBRARY_UPDATES: { id: string; ops: LibraryUpdateOp[] }[] = [
  {
    id: '2026-12-19-report-MDW-N5BS',
    ops: [
      // استبدال بصياغة التقرير
      { component: 'الواجهات', title: 'عدم تجانس في دهان الجدار الخارجي', replaces: 'اختلاف لون الدهان بالواجهة' },
      { component: 'دواليب المطبخ', title: 'فراغ بين دولاب المطبخ والجدار', replaces: 'فراغات بين الدولاب والجدار' },
      { component: 'الجدران والدهانات', title: 'رطوبة في الجدار', replaces: 'رطوبة أو تزهير' },
      { component: 'الأرضيات والوزرات', title: 'كسر في البلاط', replaces: 'كسر' },
      { component: 'البلاط (أرضيات وجدران)', title: 'ملاحظات ميول أرضيات دورات المياه', replaces: 'ميول خاطئة' },
      { component: 'المرحاض والشطاف', title: 'تسريب في وصلة خرطوم الشطاف', replaces: 'تسريب من الشطاف أو خرطومه' },
      { component: 'التكييف', title: 'ضعف في أداء وحدة التكييف', replaces: 'الوحدة لا تبرد' },
      { component: 'الأفياش والمفاتيح', title: 'بقايا دهان على مفتاح الإنارة', replaces: 'آثار دهان عليها' },
      { component: 'الأرضيات والوزرات', title: 'تطبيل في بلاط الأرضيات', replaces: 'تطبيل' },
      { component: 'الشفاط', title: 'صدور ضوضاء من مروحة الشفط', replaces: 'ضوضاء أو اهتزاز' },
      { component: 'الأبواب', title: 'ميول في الباب', replaces: 'ميول بالباب (يفتح أو يغلق لحاله)' },
      { component: 'النوافذ والجلسات', title: 'عدم تركيب شبك النوافذ', replaces: 'غياب الشبك أو تلفه' },
      { component: 'الأبواب', title: 'ارتطام لسان قفل الباب بالصفيحة المقابلة', replaces: 'لا يغلق بإحكام' },
      { component: 'غرف التفتيش (المناهل)', title: 'غطاء منهل مغطى بمواد التغطية وبقايا الإيبوكسي', replaces: 'غرفة تفتيش مغطاة أو يتعذر الوصول إليها' },
      { component: 'الأفياش والمفاتيح', title: 'استجابة متقطعة لمفتاح الإنارة', replaces: 'فيش أو مفتاح لا يعمل' },
      { component: 'الأفياش والمفاتيح', title: 'توصيل المفتاح معكوس', replaces: 'توصيل المفتاح معكوس' },
      { component: 'رخام المطبخ', title: 'كسر في رخام المطبخ أعلى مقبس الطباخ', replaces: 'كسر' },
      { component: 'البلاط (أرضيات وجدران)', title: 'فراغات في الفاصل بين الجدار والأرضية أسفل المغسلة', replaces: 'فواصل غير معبأة' },
      { component: 'التمديدات والتيار الخفيف', title: 'كيبل التلفزيون غير مسحوب', replaces: 'تمديدات التيار الخفيف غير موصلة بالمقبس الخاص بها' },
      { component: 'المرحاض والشطاف', title: 'خلل في أحد أزرار سيفون المرحاض', replaces: 'السيفون لا يعمل' },
      { component: 'الدش وحوض الاستحمام', title: 'عدم انتظام اتجاهات خروج المياه من رأس الدش', replaces: 'خرطوم أو رأس الدش تالف' },
      { component: 'المرحاض والشطاف', title: 'تغيّر في لون الترويب بجوار قاعدة المرحاض', replaces: 'تسريب عند قاعدة المرحاض أو خزانه' },
      // ملاحظات جديدة معتمدة
      { component: 'الواجهات', title: 'فراغ غير معالج في فاصل التمدد' },
      { component: 'أرضيات الفناء', title: 'فراغات في بلاط الإنترلوك' },
      { component: 'النوافذ والجلسات', title: 'بقايا دهان على إطار النافذة' },
      { component: 'دواليب المطبخ', title: 'خلل في آلية الإغلاق الهادئ لباب دولاب المطبخ' },
      { component: 'الصفايات', title: 'صدأ في صفايات دورات المياه' },
      { component: 'النوافذ والجلسات', title: 'تعذّر إقفال النوافذ لعدم وجود لسان القفل' },
      { component: 'المرحاض والشطاف', title: 'ضعف في تثبيت حامل الشطاف' },
      { component: 'النوافذ والجلسات', title: 'تعذّر فتح قفل النافذة' },
      { component: 'الأبواب', title: 'اهتزاز في مقبض الباب' },
    ],
  },
];

export const LIBRARY_UPDATE_IDS: string[] = LIBRARY_UPDATES.map((u) => u.id);

export function applyLibraryUpdates(
  library: NotesLibraryData,
  appliedIds: readonly string[] = []
): NotesLibraryData {
  const pending = LIBRARY_UPDATES.filter((u) => !appliedIds.includes(u.id));
  if (pending.length === 0) return library;
  const components = library.components.map((c) => ({ ...c, findings: [...c.findings] }));
  for (const batch of pending) {
    for (const op of batch.ops) {
      const source = DEFAULT_NOTES_LIBRARY_V5.components
        .find((c) => c.component === op.component)
        ?.findings.find((f) => f.title === op.title);
      if (!source) continue;
      let entry = components.find((c) => c.component === op.component);
      if (!entry) {
        entry = { component: op.component, findings: [] };
        components.push(entry);
      }
      if (op.replaces) {
        if (op.replaces !== op.title && entry.findings.some((f) => f.title === op.title)) continue;
        const idx = entry.findings.findIndex((f) => f.title === op.replaces);
        if (idx >= 0) entry.findings[idx] = { ...source };
        continue;
      }
      if (entry.findings.some((f) => f.title === op.title)) continue;
      entry.findings.push({ ...source });
    }
  }
  return { ...library, components };
}

/** Library from Firestore with any pending code updates merged in. */
export function loadSavedLibraryWithUpdates(raw: unknown): NotesLibraryData {
  const base = normalizeLoadedLibrary(raw);
  if (base === DEFAULT_NOTES_LIBRARY_V5) return base;
  const applied = Array.isArray((raw as { appliedUpdates?: unknown })?.appliedUpdates)
    ? ((raw as { appliedUpdates: unknown[] }).appliedUpdates.filter((x) => typeof x === 'string') as string[])
    : [];
  return applyLibraryUpdates(base, applied);
}
