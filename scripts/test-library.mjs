// The engineer's own notes library: his edits, his notes and what he hid, over the shared lists.
//   npm run test:library
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APPROVED_ITEMS, currentTitle, isApprovedTitle, withApprovedLists } from '../src/data/approvedLists.ts';
import { withFieldNotes } from '../src/data/fieldNotes.ts';
import { DEFAULT_NOTES_LIBRARY_V5 } from '../src/data/notesLibraryV5.ts';
import { withTourNotes } from '../src/data/tourNotes.ts';
import { buildGuideSteps, libraryForPlace } from '../src/lib/fieldGuide.ts';
import { findingToTemplate, libraryEditId, withMyNotes } from '../src/lib/myLibrary.ts';

const shared = withApprovedLists(withTourNotes(withFieldNotes(DEFAULT_NOTES_LIBRARY_V5)));
const before = JSON.stringify(shared);
const all = (lib) => lib.components.flatMap((c) => c.findings);
const walk = (lib) => buildGuideSteps(lib, 'غرفة النوم', 'الغرف الجافة', false);
const shown = (steps) => steps.flatMap((s) => s.groups.flatMap((g) => [...g.notes, ...g.more].map((n) => n.finding)));
const place = (lib) => all(libraryForPlace(lib, 'غرفة النوم', 'الغرف الجافة', false));
// A library note this room's walk offers
const first = walk(shared)[0].groups[0].notes[0];
const base = findingToTemplate(first.component, first.finding);
const own = (more) => ({ id: 'phr_1', category: 'تشطيبات', section: 'تشطيبات', component: first.component, title: 'ملاحظة من عندي', description: 'وصف', recommendation: 'توصية', sbcCode: '', severity: 'medium', ...more });

test('an edited note keeps its place in the walk, with the new words', () => {
  const lib = withMyNotes(shared, [{ ...base, title: 'عنوان بصياغتي', description: 'وصفي' }]);
  assert.equal(all(lib).length, all(shared).length);
  const at = walk(lib)[0].groups[0].notes[0].finding;
  assert.equal(at.title, 'عنوان بصياغتي');
  assert.equal(at.description, 'وصفي');
  assert.equal(shown(walk(lib)).length, shown(walk(shared)).length);
  assert.ok(place(lib).some((f) => f.title === 'عنوان بصياغتي'));
  assert.equal(place(lib).length, place(shared).length);
});

test('a hidden note leaves every list', () => {
  const lib = withMyNotes(shared, [{ ...base, hidden: true }]);
  assert.equal(all(lib).length, all(shared).length - 1);
  assert.ok(!shown(walk(lib)).some((f) => f.title === base.title));
});

test('his own note shows once in the walk and the lists; an unfinished or repeated one does not', () => {
  const lib = withMyNotes(shared, [own()]);
  assert.equal(shown(walk(lib)).filter((f) => f.title === 'ملاحظة من عندي').length, 1);
  assert.equal(place(lib).filter((f) => f.title === 'ملاحظة من عندي').length, 1);
  assert.equal(all(withMyNotes(shared, [own({ isCustom: true })])).length, all(shared).length);
  assert.equal(all(withMyNotes(shared, [own({ title: base.title })])).length, all(shared).length);
});

test('an edit follows a title that changed in the shared library', () => {
  const old = 'نقص الترويب في بلاط الأرضيات';
  assert.ok(isApprovedTitle(currentTitle(old)) && currentTitle(old) !== old);
  const lib = withMyNotes(shared, [own({ libraryTitle: old, title: 'ترويبة ناقصة' })]);
  assert.ok(all(lib).some((f) => f.title === 'ترويبة ناقصة' && f.libraryTitle === currentTitle(old)));
});

test('each library note has its own document, and the shared library is never changed', () => {
  const notes = new Set(shared.components.flatMap((c) => c.findings.map((f) => `${c.component}::${f.title}`)));
  const ids = new Set(shared.components.flatMap((c) => c.findings.map((f) => libraryEditId(c.component, f.title))));
  assert.equal(ids.size, notes.size);
  // The same older title under two items: only the one he changed
  const [a, b] = shared.components.filter((c) => c.findings.some((f) => f.title === 'غياب المصد'));
  const lib = withMyNotes(shared, [{ ...findingToTemplate(a.component, a.findings.find((f) => f.title === 'غياب المصد')), hidden: true }]);
  const has = (name) => lib.components.find((c) => c.component === name).findings.some((f) => f.title === 'غياب المصد');
  assert.ok(!has(a.component) && has(b.component));
  assert.ok(APPROVED_ITEMS.length > 30);
  assert.equal(JSON.stringify(shared), before);
});
