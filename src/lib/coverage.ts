import {
  DefectItem,
  NotesLibraryData,
  SoundComponentMark,
  SpaceType,
} from '../types/mudawwin';
import {
  FloorRoomGroup,
  SPACE_TYPES,
  getComponentsForSpaceType,
} from '../data/notesLibraryV5';

export type CoverageStatus = 'noted' | 'photo' | 'absent' | 'missing';

export interface CoverageItem {
  key: string;
  floor: string;
  room: string;
  component: string;
  status: CoverageStatus;
  mark?: SoundComponentMark;
}

export interface CoverageSpace {
  floor: string;
  room: string;
  items: CoverageItem[];
  missing: number;
}

export const coverageKey = (floor: string, room: string, component: string) =>
  `${floor}::${room}::${component}`;

const OUTDOOR: SpaceType[] = ['الموقع العام', 'السطح'];

/**
 * Library items expected in one space. A whole floor without rooms holds every indoor
 * space type (dry rooms, corridors, bathrooms, kitchen); site and roof keep their own items.
 */
export function coverageComponentsFor(
  library: NotesLibraryData,
  spaceType: SpaceType,
  wholeIndoorFloor: boolean
): string[] {
  if (!wholeIndoorFloor || OUTDOOR.includes(spaceType)) {
    return getComponentsForSpaceType(library, spaceType);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of SPACE_TYPES.filter((x) => !OUTDOOR.includes(x))) {
    for (const c of getComponentsForSpaceType(library, t)) {
      if (!seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
  }
  return out;
}

/** Per space: which items have a note, a sound photo, «غير موجود», or are still missing. */
export function buildCoverage(
  tree: FloorRoomGroup[],
  library: NotesLibraryData,
  defects: DefectItem[],
  marks: Record<string, SoundComponentMark> | undefined,
  getSpaceType: (floor: string, room: string) => SpaceType,
  noRooms: boolean
): CoverageSpace[] {
  const noted = new Set(
    defects.filter((d) => d.component).map((d) => coverageKey(d.floor, d.room, d.component || ''))
  );
  const spaces: CoverageSpace[] = [];
  for (const g of tree) {
    const rooms = g.isSingleSpace || g.rooms.length === 0 ? [g.floor] : g.rooms;
    for (const room of rooms) {
      const type = getSpaceType(g.floor, room);
      const comps = coverageComponentsFor(library, type, Boolean(noRooms && g.isSingleSpace));
      const items: CoverageItem[] = comps.map((component) => {
        const key = coverageKey(g.floor, room, component);
        const mark = marks?.[key];
        const status: CoverageStatus = noted.has(key)
          ? 'noted'
          : mark?.notPresent
          ? 'absent'
          : mark?.photoId
          ? 'photo'
          : 'missing';
        return { key, floor: g.floor, room, component, status, mark };
      });
      spaces.push({ floor: g.floor, room, items, missing: items.filter((i) => i.status === 'missing').length });
    }
  }
  return spaces;
}
