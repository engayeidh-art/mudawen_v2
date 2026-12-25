import { NotesLibraryData, SpaceType } from '../types/mudawwin';
import { getAllLibraryComponentNames, getComponentsForSpaceType, getFindingsForComponent } from '../data/notesLibraryV5';

/** One stop of the guided walk: what to shoot now, and the library items whose notes are offered. */
export interface GuideStep {
  label: string;
  components: string[];
}

/** Walking order inside a room. Small items that are seen together share one stop. */
const STEPS: GuideStep[] = [
  { label: 'الجدران', components: ['الجدران'] },
  { label: 'الأسقف', components: ['الأسقف'] },
  { label: 'الأرضيات', components: ['الأرضيات'] },
  { label: 'الأبواب', components: ['الأبواب'] },
  { label: 'النوافذ', components: ['النوافذ'] },
  { label: 'الدرج', components: ['الدرج'] },
  { label: 'الدواليب', components: ['الدواليب'] },
  { label: 'الأدوات الصحية', components: ['الأدوات الصحية'] },
  { label: 'المياه والصفايات', components: ['شبكة المياه والتغذية', 'الصفايات', 'السخانات'] },
  { label: 'الخزانات والمضخات', components: ['الخزانات', 'المضخات'] },
  {
    label: 'الكهرباء',
    components: [
      'المفاتيح والأفياش',
      'الإنارة',
      'الأسلاك والتمديدات',
      'لوحات التوزيع',
      'التأريض والحماية',
      'التيار الخفيف',
    ],
  },
  { label: 'التكييف والشفاط', components: ['التكييف', 'الشفاط'] },
  { label: 'الواجهات', components: ['الواجهات'] },
];

/** Stops for one space: only items that belong to it and have notes; unknown items get their own stop. */
export function buildGuideSteps(library: NotesLibraryData, spaceType: SpaceType, wholeFloor: boolean): GuideStep[] {
  const names = (
    wholeFloor ? getAllLibraryComponentNames(library) : getComponentsForSpaceType(library, spaceType)
  ).filter((c) => getFindingsForComponent(library, c).length > 0);
  const left = new Set(names);
  const steps: GuideStep[] = [];
  for (const step of STEPS) {
    const components = step.components.filter((c) => left.has(c));
    components.forEach((c) => left.delete(c));
    if (components.length === 1) steps.push({ label: step.components.length > 1 ? components[0] : step.label, components });
    else if (components.length > 1) steps.push({ label: step.label, components });
  }
  left.forEach((c) => steps.push({ label: c, components: [c] }));
  return steps;
}

/** Kept on this phone: guide on/off, and how far each room of the report got ("floor::room" → stops done). */
export interface GuideProgress {
  on: boolean;
  done: Record<string, number>;
}

const key = (reportId: string) => `mudawwin_guide_${reportId}`;

export function readGuide(reportId: string): GuideProgress {
  try {
    const v = JSON.parse(localStorage.getItem(key(reportId)) || 'null');
    if (v && typeof v === 'object') return { on: Boolean(v.on), done: v.done && typeof v.done === 'object' ? v.done : {} };
  } catch {
    // unreadable: start fresh
  }
  return { on: false, done: {} };
}

export function writeGuide(reportId: string, value: GuideProgress): void {
  try {
    localStorage.setItem(key(reportId), JSON.stringify(value));
  } catch {
    // storage blocked: the guide still works until the screen closes
  }
}
