import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SELECTION_SUMMARY_LIMIT,
  describePickerActions,
  listedPickerEntries,
  summarizePickerSelection,
} from '../../src/lib/pickerSelection.js';

const entry = (dbId, extra = {}) => ({ key: `key:${dbId}`, dbId, title: `${dbId} title`, ...extra });

test('the selection summary names the first selected databases and counts the rest', () => {
  const many = Array.from({ length: SELECTION_SUMMARY_LIMIT + 3 }, (_, index) => entry(`db_${index}`));
  const summary = summarizePickerSelection(many);
  assert.deepEqual(
    summary.named.map(({ dbId }) => dbId),
    many.slice(0, SELECTION_SUMMARY_LIMIT).map(({ dbId }) => dbId),
  );
  assert.equal(summary.more, 3);

  // A selection that fits is named in full.
  const few = [entry('a'), entry('b'), entry('c'), entry('d')];
  assert.deepEqual(summarizePickerSelection(few), { named: few, more: 0 });
  assert.deepEqual(summarizePickerSelection([]), { named: [], more: 0 });
});

test('reviewing lists the entries selected when the review started, unchecked or not, and the search still applies', () => {
  const entries = [entry('alpha'), entry('beta', { dbUrl: 'https://example.com/beta.json' }), entry('gamma'), entry('delta')];
  const reviewKeys = new Set(['key:alpha', 'key:beta', 'key:gamma']);

  assert.deepEqual(
    listedPickerEntries(entries, { query: '' }).map(({ dbId }) => dbId),
    ['alpha', 'beta', 'gamma', 'delta'],
  );
  // The review keeps its own keys: unchecking an entry does not take it off the list.
  assert.deepEqual(
    listedPickerEntries(entries, { query: '', reviewKeys }).map(({ dbId }) => dbId),
    ['alpha', 'beta', 'gamma'],
  );
  assert.deepEqual(
    listedPickerEntries(entries, { query: 'example.com', reviewKeys }).map(({ dbId }) => dbId),
    ['beta'],
  );
  assert.deepEqual(listedPickerEntries(entries, { query: 'delta', reviewKeys }), []);
});

test('Compare compares two selected databases, and says so while there are more or fewer', () => {
  const selected = (count, options) => describePickerActions(Array.from({ length: count }, (_, index) => entry(`db_${index}`)), options);

  assert.deepEqual([0, 1, 2, 3].map((count) => selected(count).compare.disabled), [true, true, false, true]);
  assert.deepEqual([1, 2].map((count) => selected(count).compare.hint), ['Select two databases to compare them.', '']);
  // Opening them does not depend on it.
  assert.deepEqual([0, 1, 3].map((count) => selected(count).open), [
    { label: 'Open selected databases', disabled: true },
    { label: 'Open selected database', disabled: false },
    { label: 'Open 3 selected databases', disabled: false },
  ]);
  // Up to four, when that many can be compared.
  assert.deepEqual([1, 2, 4, 5].map((count) => selected(count, { maxCompared: 4 }).compare.disabled), [true, false, false, true]);
  assert.equal(selected(1, { maxCompared: 4 }).compare.hint, 'Select two to 4 databases to compare them.');
});

test('while choosing what to compare the loaded database with, the picker’s only button compares it with the selected one', () => {
  const loaded = { inspection: { overview: { dbId: 'loaded' }, source: { sourceKind: 'url', sourceLabel: 'https://example.com/loaded.json' } } };
  const again = entry('loaded', { dbUrl: 'https://example.com/loaded.json' });
  const next = (entries, options) => describePickerActions(entries, { loadedDatabases: [loaded], compareNext: true, ...options });
  const url = (dbId) => entry(dbId, { dbUrl: `https://example.com/${dbId}.json` });

  assert.deepEqual(next([]), { open: { label: 'Compare selected database', disabled: true }, compare: null });
  assert.deepEqual(next([url('a')]).open, { label: 'Compare selected database', disabled: false });
  assert.deepEqual(next([url('a'), url('b')]).open, { label: 'Compare 2 selected databases', disabled: true });
  // The loaded one, selected with another, is already there; alone, it is compared with what its URL holds now.
  assert.equal(next([url('a'), again]).open.disabled, false);
  assert.equal(next([again]).open.disabled, false);
  assert.equal(next([url('a'), url('b')], { maxCompared: 4 }).open.disabled, false);
});
