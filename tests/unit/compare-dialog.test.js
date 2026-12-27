import assert from 'node:assert/strict';
import test from 'node:test';

import {
  compareDialogLink,
  describeComparePlaces,
  describeCompareStatus,
  findChosenItem,
  findChosenKeys,
} from '../../src/lib/compareDialog.js';

const urlOf = (name) => `https://example.com/${name}.json`;
let ids = 0;

// A database in a place of the dialog, chosen by its URL.
function chosen(dbId, { url = urlOf(dbId), source = {} } = {}) {
  ids += 1;
  const inspection = { overview: { dbId }, source: { sourceKind: 'url', sourceLabel: url, sourceUrl: url, ...source } };
  return { id: ids, label: url, entry: { dbUrl: url }, database: { inspection, filterDefaults: {} }, replaced: null };
}

// An uploaded one.
const uploaded = (dbId, file, hash) => ({
  ...chosen(dbId, { url: `blob:${file}`, source: { sourceKind: 'upload', sourceLabel: file, sourceUrl: `blob:${file}`, contentHash: hash } }),
  label: file,
  entry: null,
});

// One being read: an entry with its db_id, or just a URL.
function reading(entry) {
  ids += 1;
  return { id: ids, label: entry.dbUrl, entry, database: null, replaced: null };
}

const shown = (items, maxCompared) =>
  describeComparePlaces(items, maxCompared).map(({ item, group, name, from }) => [group?.mark ?? null, name, from, item !== null]);

test('there are places for two databases, each with the mark and colors it gets in the comparison', () => {
  assert.deepEqual(shown([], 2), [
    ['−', '', '', false],
    ['+', '', '', false],
  ]);
  assert.deepEqual(shown([chosen('alpha')], 2), [
    ['−', 'alpha', urlOf('alpha'), true],
    ['+', '', '', false],
  ]);
  const colors = describeComparePlaces([], 2).map(({ group }) => group.colors['--diff']);
  assert.equal(new Set(colors).size, 2);
  assert.ok(colors.every(Boolean));
});

test('two databases with the same db_id are told apart, and one that is not known yet has only its URL', () => {
  const alphas = [chosen('alpha', { url: urlOf('old') }), chosen('alpha', { url: urlOf('new') })];
  assert.deepEqual(shown(alphas, 2), [
    ['−', 'alpha (first)', urlOf('old'), true],
    ['+', 'alpha (second)', urlOf('new'), true],
  ]);
  // Two that are not known are not the same one.
  assert.deepEqual(shown([reading({ dbUrl: urlOf('one') }), reading({ dbUrl: urlOf('two') })], 2), [
    ['−', '', urlOf('one'), true],
    ['+', '', urlOf('two'), true],
  ]);
  // The catalog knows the db_id of its own.
  assert.deepEqual(shown([alphas[0], reading({ dbId: 'beta', dbUrl: urlOf('beta') })], 2)[1], ['+', 'beta', urlOf('beta'), true]);
});

test('while more databases can be compared, there is a place for one more', () => {
  const four = ['one', 'two', 'three', 'four'].map((dbId) => chosen(dbId));
  assert.deepEqual(shown(four.slice(0, 1), 4).map(([mark]) => mark), ['−', '+']);
  assert.deepEqual(shown(four.slice(0, 2), 4), [
    ['−', 'one', urlOf('one'), true],
    ['+', 'two', urlOf('two'), true],
    [null, '', '', false],
  ]);
  assert.deepEqual(shown(four.slice(0, 3), 4).map(([mark]) => mark), ['A', 'B', 'C', null]);
  assert.deepEqual(shown(four, 4).map(([mark]) => mark), ['A', 'B', 'C', 'D']);
});

test('the databases can be compared once there are two, and all are read', () => {
  const status = (items, maxCompared = 2) => {
    const { ready, text } = describeCompareStatus(items, maxCompared);
    return `${text}${ready ? ' ✓' : ''}`;
  };
  const three = ['one', 'two', 'three'].map((dbId) => chosen(dbId));
  assert.equal(status([]), 'Choose two databases.');
  assert.equal(status(three.slice(0, 1)), 'Choose one more database.');
  assert.equal(status(three.slice(0, 2)), 'Ready to compare. ✓');
  assert.equal(status(three.slice(0, 2), 4), 'Ready to compare, or add another. ✓');
  assert.equal(status(three, 3), 'Ready to compare. ✓');
  assert.equal(status([three[0], reading({ dbUrl: urlOf('two') })]), 'Reading 1 database…');
  assert.equal(status([reading({ dbUrl: urlOf('one') }), reading({ dbUrl: urlOf('two') })]), 'Reading 2 databases…');
});

test('the listed databases that are in the dialog are checked, by their URL or the content of their file', () => {
  const entries = [
    { key: 'one', dbId: 'one', dbUrl: urlOf('one') },
    { key: 'two', dbId: 'two', dbUrl: urlOf('two') },
    { key: 'file', dbId: 'file', hash: 'abc' },
    { key: 'none', dbId: 'none', dbUrl: urlOf('none') },
  ];
  const keys = (...items) => [...findChosenKeys(entries, items)];
  assert.deepEqual(keys(), []);
  assert.deepEqual(keys(chosen('one')), ['one']);
  // While they are read, too.
  assert.deepEqual(keys(reading({ dbUrl: 'HTTPS://example.com/two.json' })), ['two']);
  assert.deepEqual(keys(uploaded('file', 'file.json', 'abc')), ['file']);
  assert.deepEqual(keys({ ...reading({ hash: 'abc' }) }), ['file']);
  // A file still being read from the dialog itself is no entry's.
  assert.deepEqual(keys({ ...uploaded('file', 'file.json', 'abc'), database: null }), []);
});

test('of several databases that come from one entry, its checkbox takes out the last one', () => {
  const items = [chosen('alpha'), chosen('beta'), chosen('alpha')];
  assert.equal(findChosenItem(items, { key: 'a', dbUrl: urlOf('alpha') }), items[2]);
  assert.equal(findChosenItem(items, { key: 'b', dbUrl: urlOf('beta') }), items[1]);
  assert.equal(findChosenItem(items, { key: 'c', dbUrl: urlOf('gamma') }), null);
});

test('the link of the dialog names the databases that have a URL', () => {
  const link = (...items) => compareDialogLink(items);
  assert.deepEqual(link(), { databases: [], compare: 'differences', overrides: {}, at: '' });
  assert.deepEqual(
    link(chosen('one'), uploaded('two', 'two.json', 'x'), reading({ dbUrl: urlOf('three') }), chosen('four')).databases,
    [urlOf('one'), urlOf('four')],
  );
});
