import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHOOSER_FULL,
  buildChooserLink,
  chosenUrls,
  describeComparePlaces,
  describeCompareStatus,
  entriesToJoin,
  findChosenItem,
  findChosenKeys,
  findSameItem,
} from '../../src/lib/compareChooser.js';

const urlOf = (name) => `https://example.com/${name}.json`;
let ids = 0;

// A database in a place of the chooser, chosen by its URL.
function chosen(dbId, { url = urlOf(dbId), source = {} } = {}) {
  ids += 1;
  const inspection = { overview: { dbId }, source: { sourceKind: 'url', sourceLabel: url, sourceUrl: url, ...source } };
  return { id: ids, label: url, entry: { dbUrl: url }, database: { inspection, filterDefaults: {} } };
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
  return { id: ids, label: entry.dbUrl, entry, database: null };
}

const shown = (items) =>
  describeComparePlaces(items).map(({ item, group, name, from }) => [group?.mark ?? null, name, from, item !== null]);

test('there are places for two databases at first, each with the mark and colors it gets in the comparison', () => {
  assert.deepEqual(shown([]), [
    ['−', '', '', false],
    ['+', '', '', false],
  ]);
  assert.deepEqual(shown([chosen('alpha')]), [
    ['−', 'alpha', urlOf('alpha'), true],
    ['+', '', '', false],
  ]);
  const colors = describeComparePlaces([]).map(({ group }) => group.colors['--diff']);
  assert.equal(new Set(colors).size, 2);
  assert.ok(colors.every(Boolean));
});

test('two databases with the same db_id are told apart, and one that is not known yet has only its URL', () => {
  const alphas = [chosen('alpha', { url: urlOf('old') }), chosen('alpha', { url: urlOf('new') })];
  assert.deepEqual(shown(alphas).slice(0, 2), [
    ['−', 'alpha (first)', urlOf('old'), true],
    ['+', 'alpha (second)', urlOf('new'), true],
  ]);
  // Two that are not known are not the same one.
  assert.deepEqual(shown([reading({ dbUrl: urlOf('one') }), reading({ dbUrl: urlOf('two') })]).slice(0, 2), [
    ['−', '', urlOf('one'), true],
    ['+', '', urlOf('two'), true],
  ]);
  // The catalog knows the db_id of its own.
  assert.deepEqual(shown([alphas[0], reading({ dbId: 'beta', dbUrl: urlOf('beta') })])[1], ['+', 'beta', urlOf('beta'), true]);
});

test('while more databases can be compared, there is a place for one more', () => {
  const four = ['one', 'two', 'three', 'four'].map((dbId) => chosen(dbId));
  assert.deepEqual(shown(four.slice(0, 1)).map(([mark]) => mark), ['−', '+']);
  assert.deepEqual(shown(four.slice(0, 2)), [
    ['−', 'one', urlOf('one'), true],
    ['+', 'two', urlOf('two'), true],
    [null, '', '', false],
  ]);
  assert.deepEqual(shown(four.slice(0, 3)).map(([mark]) => mark), ['A', 'B', 'C', null]);
  assert.deepEqual(shown(four).map(([mark]) => mark), ['A', 'B', 'C', 'D']);
});

test('the databases can be compared once there are two, and all are read, and no more can be added once every place is taken', () => {
  // What the chooser says, with ✓ when they can be compared and "full" when every place is taken.
  const status = (items) => {
    const { ready, full, text } = describeCompareStatus(items);
    return [text, ready && '✓', full && 'full'].filter(Boolean).join(' ');
  };
  const four = ['one', 'two', 'three', 'four'].map((dbId) => chosen(dbId));
  assert.equal(status([]), 'Choose two to four databases.');
  assert.equal(status(four.slice(0, 1)), 'Choose one more database.');
  assert.equal(status(four.slice(0, 2)), 'Ready to compare, or add another. ✓');
  assert.equal(status(four.slice(0, 3)), 'Ready to compare, or add another. ✓');
  assert.equal(status(four), 'Ready to compare. Four is the most: remove one to add another. ✓ full');
  assert.equal(status([four[0], reading({ dbUrl: urlOf('two') })]), 'Reading 1 database…');
  assert.equal(status([reading({ dbUrl: urlOf('one') }), reading({ dbUrl: urlOf('two') })]), 'Reading 2 databases…');
  // One being read has its place already.
  assert.equal(status([...four.slice(0, 3), reading({ dbUrl: urlOf('four') })]), 'Reading 1 database… full');
  assert.equal(CHOOSER_FULL, 'Four is the most: remove one to add another.');
});

test('the listed databases that are chosen are checked, by their URL or the content of their file', () => {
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
  // A file added to the chooser, still being read, is no entry's.
  assert.deepEqual(keys({ ...uploaded('file', 'file.json', 'abc'), database: null }), []);
});

test('the databases of a list that are not chosen join the ones that are, or all of them when they all are', () => {
  const entries = [
    { key: 'one', dbId: 'one', dbUrl: urlOf('one') },
    { key: 'two', dbId: 'two', dbUrl: urlOf('two') },
    { key: 'three', dbId: 'three', dbUrl: urlOf('three') },
  ];
  const joining = (...items) => entriesToJoin(entries, items).map(({ key }) => key);
  assert.deepEqual(joining(), ['one', 'two', 'three']);
  assert.deepEqual(joining(chosen('two')), ['one', 'three']);
  // One being read is there already.
  assert.deepEqual(joining(chosen('two'), reading({ dbUrl: urlOf('three') })), ['one']);
  assert.deepEqual(joining(chosen('one'), chosen('two'), chosen('three')), ['one', 'two', 'three']);
  assert.deepEqual(entriesToJoin([], [chosen('one')]), []);

  // One whose website cannot be read, read from the database it is a fork of, is not that one.
  const fork = chosen('one', { url: urlOf('fork'), source: { sourceUrl: urlOf('one'), standInUrl: urlOf('one') } });
  assert.deepEqual(joining(fork), ['one', 'two', 'three']);
  assert.deepEqual(entriesToJoin([...entries, { key: 'fork', dbId: 'one', dbUrl: urlOf('fork') }], [fork]).map(({ key }) => key), ['one', 'two', 'three']);
});

test('of several databases that come from one entry, its checkbox takes out the last one', () => {
  const items = [chosen('alpha'), chosen('beta'), chosen('alpha')];
  assert.equal(findChosenItem(items, { key: 'a', dbUrl: urlOf('alpha') }), items[2]);
  assert.equal(findChosenItem(items, { key: 'b', dbUrl: urlOf('beta') }), items[1]);
  assert.equal(findChosenItem(items, { key: 'c', dbUrl: urlOf('gamma') }), null);
});

test('a database is found among the chosen ones by the URL or the file it comes from', () => {
  const items = [chosen('alpha'), uploaded('beta', 'beta.json', 'abc'), chosen('alpha', { url: urlOf('fork') })];
  assert.equal(findSameItem(items, chosen('alpha').database), items[0]);
  assert.equal(findSameItem(items, uploaded('beta', 'copy.json', 'abc').database), items[1]);
  assert.equal(findSameItem(items, chosen('alpha', { url: urlOf('fork') }).database), items[2]);
  assert.equal(findSameItem(items, chosen('alpha', { url: urlOf('another') }).database), null);
  assert.equal(findSameItem(items, uploaded('beta', 'other.json', 'def').database), null);
});

test('the link names the chosen databases that have a URL, being read or not, and says that they are still being chosen', () => {
  const items = [chosen('one'), uploaded('two', 'two.json', 'x'), reading({ dbUrl: urlOf('three') }), reading({ dbUrl: 'four' })];
  // A db_id is not a URL, and what a file is read from has none.
  assert.deepEqual(chosenUrls(items), [urlOf('one'), urlOf('three')]);
  assert.deepEqual(chosenUrls([{ ...items[1], database: null }]), []);

  const filter = { isSet: true, value: 'arcade' };
  const link = (...chosenItems) => buildChooserLink(chosenItems, filter);
  assert.deepEqual(link(), { databases: [], compare: 'differences', filter, overrides: {} });
  assert.deepEqual(link(items[0]), { databases: [urlOf('one')], compare: 'differences', filter, overrides: {} });
  assert.deepEqual(link(items[0], items[2]), { databases: [urlOf('one'), urlOf('three')], compare: 'choose', filter, overrides: {} });
  // The link of their comparison is another, whether or not it can name them.
  assert.deepEqual(link(items[1], items[1]), { databases: [], compare: 'choose', filter, overrides: {} });
});
