import { useMemo, useSyncExternalStore } from 'react';
import { NotesLibraryData, PhrasebookTemplate } from '../types/mudawwin';
import { withMyNotes } from './myLibrary';
import { useProOpen } from './subscription';

/** The engineer's saved notes, shared with every screen. App.tsx keeps them up to date. */
let current: PhrasebookTemplate[] = [];
const listeners = new Set<() => void>();

export function setMyNotes(notes: PhrasebookTemplate[]): void {
  current = notes;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The library with the engineer's own notes and wording. Without «محترف» it is the shared one; his edits wait for him. */
export function useMyLibrary(library: NotesLibraryData): NotesLibraryData {
  const saved = useSyncExternalStore(subscribe, () => current, () => current);
  const open = useProOpen();
  return useMemo(() => (open ? withMyNotes(library, saved) : library), [library, saved, open]);
}
