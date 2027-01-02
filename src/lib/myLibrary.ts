import { currentItem, currentTitle, isApprovedTitle } from '../data/approvedLists';
import {
  actionTypeToLegacySeverity,
  normalizeActionType,
  normalizeArabicSearch,
  normalizeFindingType,
  normalizeSection,
} from '../data/notesLibraryV5';
import { LibraryFindingItem, NotesLibraryData, PhrasebookTemplate } from '../types/mudawwin';

/**
 * «محترف»: the engineer's own notes library. Everything is kept in his account (workspaces/…/phrasebook), next to the
 * notes he adds himself, and laid over the shared library when it is shown. The shared library and everyone else's
 * stay as they are.
 *
 * A document with `libraryTitle` is his version of that library note, or hides it (`hidden`). The others are his own.
 */

const key = normalizeArabicSearch;

/** His version of a library note, not a note of his own. */
export const isLibraryEdit = (t: PhrasebookTemplate): boolean => Boolean(t.libraryTitle);

/** The title a library note is known by, whatever he named it. */
export const libraryTitleOf = (f: LibraryFindingItem): string => f.libraryTitle || f.title;

/**
 * Which library note this is, also after the shared library renamed it. An approved title is in one item only; older
 * notes can repeat a title under two items, and those are two notes.
 */
export function noteKey(component: string | undefined, libraryTitle: string): string {
  const title = currentTitle(libraryTitle);
  return isApprovedTitle(title) ? key(title) : `${key(currentItem((component || '').trim(), title))}::${key(title)}`;
}

/** One document for each library note, so saving again replaces his earlier version. */
export function libraryEditId(component: string | undefined, libraryTitle: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const ch of noteKey(component, libraryTitle)) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `lib_${(a >>> 0).toString(36)}_${(b >>> 0).toString(36)}`;
}

/** His edits by the library note they belong to now (see noteKey). */
export function editsByNote(notes: PhrasebookTemplate[]): Map<string, PhrasebookTemplate> {
  const map = new Map<string, PhrasebookTemplate>();
  for (const n of notes) {
    if (!n.libraryTitle) continue;
    map.set(noteKey(n.component, n.libraryTitle), n);
  }
  return map;
}

function toFinding(n: PhrasebookTemplate): LibraryFindingItem {
  return {
    title: n.title,
    ...(n.shortTitle ? { shortTitle: n.shortTitle } : {}),
    section: normalizeSection(n.section || n.category),
    actionType: normalizeActionType(n.actionType, n.severity),
    findingType: normalizeFindingType(n.findingType),
    description: n.description || '',
    recommendation: n.recommendation || '',
    reference: n.sbcCode || '',
  };
}

/** The library as this engineer works with it: his wording, without what he hid, and his own notes under their items. */
export function withMyNotes(library: NotesLibraryData, notes: PhrasebookTemplate[]): NotesLibraryData {
  if (notes.length === 0) return library;
  const edits = editsByNote(notes);
  const seen = new Set<string>();
  const components = library.components.map((c) => ({
    ...c,
    findings: c.findings.flatMap((f): LibraryFindingItem[] => {
      const edit = edits.get(noteKey(c.component, f.title));
      if (edit?.hidden) return [];
      const shown = edit ? { ...f, ...toFinding(edit), section: f.section, libraryTitle: f.title } : f;
      seen.add(key(shown.title));
      return [shown];
    }),
  }));
  const byName = new Map(components.map((c) => [key(c.component), c]));
  for (const n of notes) {
    // A note typed during a visit waits for its text in «إضافاتي من الميدان» first
    if (n.libraryTitle || n.isCustom || !n.title || seen.has(key(n.title))) continue;
    const item = (n.component || '').trim();
    const home = byName.get(key(item)) || byName.get(key(currentItem(item, n.title)));
    if (!home) continue;
    seen.add(key(n.title));
    home.findings.push({ ...toFinding(n), mine: true });
  }
  return { ...library, components };
}

/** A library note as the form edits it. */
export function findingToTemplate(component: string, f: LibraryFindingItem): PhrasebookTemplate {
  const section = normalizeSection(f.section);
  const actionType = normalizeActionType(f.actionType);
  return {
    id: libraryEditId(component, libraryTitleOf(f)),
    component,
    category: section,
    section,
    actionType,
    findingType: normalizeFindingType(f.findingType),
    severity: actionTypeToLegacySeverity(actionType),
    title: f.title,
    shortTitle: f.shortTitle || '',
    description: f.description,
    recommendation: f.recommendation,
    sbcCode: f.reference || '',
    libraryTitle: libraryTitleOf(f),
    isBuiltIn: true,
  };
}
