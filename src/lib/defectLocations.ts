import { DefectItem, DefectLocation, DefectPhoto } from '../types/mudawwin';

type Placed = Pick<DefectItem, 'floor' | 'room' | 'locations'>;

/** "floor › room", or just the floor when the floor is one space (no rooms / الموقع العام / السطح). */
export function formatLocationLabel(floor: string, room: string): string {
  const f = (floor || '').trim();
  const r = (room || '').trim();
  if (!r || r === f || r === 'غير محدد') return f || r;
  return `${f} › ${r}`;
}

export const locationKey = (l: DefectLocation): string => `${l.floor}::${l.room}`;

export function uniqueLocations(list: DefectLocation[]): DefectLocation[] {
  const seen = new Set<string>();
  return list.filter((l) => {
    const k = locationKey(l);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Every place of a note: one for an ordinary note, several for a merged one. */
export function defectLocations(d: Placed): DefectLocation[] {
  return d.locations && d.locations.length > 1 ? d.locations : [{ floor: d.floor || '', room: d.room || '' }];
}

/** «الدور الأرضي، الدور الأول» — rooms of one floor are listed together: «الدور الأول (المجلس، الصالة)». */
export function locationsLabel(list: DefectLocation[]): string {
  if (list.length === 0) return '';
  if (list.length === 1) return formatLocationLabel(list[0].floor, list[0].room);
  const byFloor = new Map<string, string[]>();
  for (const l of list) {
    const f = (l.floor || '').trim();
    const r = (l.room || '').trim();
    if (!byFloor.has(f)) byFloor.set(f, []);
    if (r && r !== f && r !== 'غير محدد') byFloor.get(f)!.push(r);
  }
  return [...byFloor.entries()].map(([f, rooms]) => (rooms.length ? `${f} (${rooms.join('، ')})` : f)).join('، ');
}

export function defectLocationLabel(d: Placed): string {
  return locationsLabel(defectLocations(d)) || 'غير محدد';
}

export function photoLocation(d: Placed, p: DefectPhoto): DefectLocation {
  return { floor: p.floor || d.floor || '', room: p.room || p.floor || d.room || '' };
}
