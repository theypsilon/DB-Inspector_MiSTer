import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COMPARABLE_COUNT_IN_WORDS,
  MAX_COMPARED_DATABASES,
  buildComparisonLink,
  canCompareCount,
  compareDatabaseViews,
  compareOverviews,
  countInWords,
  describeEqualContent,
  describeNothingShown,
  describeSides,
  describeTally,
  markChangedParts,
  nameDatabases,
  onlyDifferences,
  onlyModified,
  onlySame,
  startComparisonFilters,
} from '../../src/lib/compare.js';
import { NO_COMBINED_FILTERS, UNSET_FILTER } from '../../src/lib/combinedFilters.js';
import { applyInspectionFilter, loadDatabaseSourceFile } from '../../src/lib/database.js';
import { NO_FILTER_DEFAULTS, buildListEntryFilterDefaults } from '../../src/lib/filterDefaults.js';
import { buildComparisonSummaryCopy } from '../../src/lib/utils.js';
import { buildShownComparison } from '../../src/model/views.js';

const COMMIT_ONE = '1'.repeat(40);
const COMMIT_TWO = '2'.repeat(40);

function database(dbId, content = {}) {
  return { db_id: dbId, v: 1, timestamp: 1710000000, base_files_url: `https://example.com/${dbId}/`, files: {}, folders: {}, archives: {}, ...content };
}

async function inspect(db) {
  const source = await loadDatabaseSourceFile(new File([JSON.stringify(db)], `${db.db_id}.json`, { type: 'application/json' }));
  return source.inspection;
}

// Compares databases as the page does: each filtered with the same FILTER, then merged.
async function compare(databases, filter = '') {
  const inspections = await Promise.all(databases.map(inspect));
  return compareDatabaseViews(
    inspections.map((inspection) => ({ dbId: inspection.overview.dbId, view: applyInspectionFilter(inspection, filter) })),
  );
}

const files = (content) => database('db', { files: content });

// The rows of a tree, each as its depth, name, and which databases have it: the marks of those that
// do when some do not, ≠ when they all have it but not alike, and = when it is the same.
function rowsOf(tree, depth = 0) {
  return tree.children.flatMap((node) => [
    `${'  '.repeat(depth)}${markOf(node.comparison)} ${node.name}`,
    ...(node.children ? rowsOf(node, depth + 1) : []),
  ]);
}

function markOf({ status, group }) {
  return { same: '=', changed: '≠', partial: group.mark }[status];
}

// The entry at a path, written without the / that ends the path of a folder no database lists.
function findNode(nodes, path) {
  for (const node of nodes) {
    const found = node.path.replace(/\/$/, '') === path ? node : findNode(node.children ?? [], path);
    if (found) {
      return found;
    }
  }
  return null;
}

const nodeAt = (comparison, path) => findNode(comparison.filesystemTree.children, path);

// A field's values with the marks of the databases that have each, or its only value.
const versionsOf = (field) => (field.versions ? field.versions.map(({ group, field: { value } }) => `${group.mark} ${value}`) : field.value);
const detailOf = (entry, label) => versionsOf(entry.details.find((field) => field.label === label));
const differencesOf = (entry) => entry.comparison.differences.map(({ label }) => label);
const tagsOf = (entry) =>
  (entry.primaryFields.find(({ kind }) => kind === 'tags')?.value ?? []).map(({ label, group }) => (group ? `${group.mark} ${label}` : label));

const tallyOf = ({ total, same, changed, partial }) => ({
  total,
  same,
  changed,
  ...Object.fromEntries(partial.map(({ group, count }) => [group.mark, count])),
});

test('what only one database has is marked as its own, down to the whole tree of a folder', async () => {
  const comparison = await compare([
    database('old', {
      files: { 'games/NES/gone.nes': { hash: 'a', size: 1 }, 'games/kept.txt': { hash: 'k', size: 1 } },
      folders: { games: {}, 'games/NES': {} },
    }),
    database('new', {
      files: { 'games/kept.txt': { hash: 'k', size: 1 }, 'games/SNES/Hacks/new.sfc': { hash: 'b', size: 1 }, 'a.txt': { hash: 'c', size: 1 } },
      folders: { games: {}, 'games/SNES': {}, 'games/SNES/Hacks': {} },
    }),
  ]);

  // Rows keep a tree's order, folders first and then by name, whichever database they come from.
  assert.deepEqual(rowsOf(comparison.filesystemTree), [
    '= games',
    '  − NES',
    '    − gone.nes',
    '  + SNES',
    '    + Hacks',
    '      + new.sfc',
    '  = kept.txt',
    '+ a.txt',
  ]);
  assert.deepEqual(comparison.sides.map(({ name, mark, group }) => [name, mark, group.key, group.label]), [
    ['old', '−', '0', 'old'],
    ['new', '+', '1', 'new'],
  ]);
  const nes = nodeAt(comparison, 'games/NES');
  assert.equal(nes.comparison.group, comparison.sides[0].group);
  assert.deepEqual(nes.comparison.differences, []);
});

test('folders and archives count what is inside them, as their rows show it', async () => {
  const comparison = await compare([
    database('old', {
      files: { 'a/one.txt': { hash: 'a', size: 1 }, 'a/b/two.txt': { hash: 'b', size: 1 }, 'a/b/three.txt': { hash: 'c', size: 1 } },
      folders: { a: {}, 'a/b': {} },
    }),
    database('new', {
      files: { 'a/one.txt': { hash: 'a', size: 1 }, 'a/b/two.txt': { hash: 'B2', size: 1 }, 'a/c/four.txt': { hash: 'd', size: 1 } },
      folders: { a: {}, 'a/b': {}, 'a/c': {} },
    }),
  ]);

  // a holds one.txt and b, alike; two.txt, changed; three.txt, gone; and c with four.txt, new.
  assert.deepEqual(tallyOf(nodeAt(comparison, 'a').comparison.inside), { total: 6, same: 2, changed: 1, '−': 1, '+': 2 });
  assert.deepEqual(tallyOf(nodeAt(comparison, 'a/b').comparison.inside), { total: 2, same: 0, changed: 1, '−': 1 });
  assert.equal(nodeAt(comparison, 'a/one.txt').comparison.inside, null);
  assert.deepEqual(tallyOf(comparison.summary.files), { total: 4, same: 1, changed: 1, '−': 1, '+': 1 });
  assert.deepEqual(tallyOf(comparison.summary.folders), { total: 3, same: 2, changed: 0, '+': 1 });
  assert.equal(describeTally(comparison.summary.files), '1 only in old, 1 only in new, 1 different');
});

test('a file that changed keeps one row, with each value of what differs and the databases that have it', async () => {
  const comparison = await compare([
    database('old', { files: { 'x.rbf': { hash: 'aaa', size: 10, reboot: true }, 'same.rbf': { hash: 'sss', size: 5 } } }),
    database('new', { files: { 'x.rbf': { hash: 'bbb', size: 20, reboot: true }, 'same.rbf': { hash: 'SSS', size: 5 } } }),
  ]);
  const changed = nodeAt(comparison, 'x.rbf');

  assert.equal(changed.comparison.status, 'changed');
  assert.deepEqual(differencesOf(changed), ['MD5 HASH', 'Size']);
  assert.deepEqual(detailOf(changed, 'MD5 HASH'), ['− aaa', '+ bbb']);
  assert.deepEqual(detailOf(changed, 'Size'), ['− 10 B (10 bytes)', '+ 20 B (20 bytes)']);
  // What does not differ is as it is in a database shown alone.
  assert.equal(detailOf(changed, 'Reboot'), 'Yes');
  // Each version has its own download, among its details.
  assert.equal(changed.downloadUrl, null);

  // A hash in another letter case is the same hash.
  const same = nodeAt(comparison, 'same.rbf');
  assert.equal(same.comparison.status, 'same');
  assert.equal(same.downloadUrl, 'https://example.com/old/same.rbf');
});

test('a value only some databases give is a difference, with the ones that give it', async () => {
  const comparison = await compare([files({ 'x.rbf': { hash: 'aaa', size: 10 } }), files({ 'x.rbf': { size: 10 } })]);

  assert.deepEqual(differencesOf(nodeAt(comparison, 'x.rbf')), ['MD5 HASH']);
  assert.deepEqual(detailOf(nodeAt(comparison, 'x.rbf'), 'MD5 HASH'), ['− aaa']);
});

test('every property of a file is compared, and lists in any order', async () => {
  const comparison = await compare([
    files({ 'x.rbf': { hash: 'a', size: 1, overwrite: false, path: 'pext', tangle: ['one', 'two'] }, 'y.rbf': { hash: 'a', size: 1, tangle: ['one', 'two'] } }),
    files({ 'x.rbf': { hash: 'a', size: 1, reboot: true, tangle: ['one'] }, 'y.rbf': { hash: 'a', size: 1, tangle: ['two', 'one'] } }),
  ]);
  const changed = nodeAt(comparison, 'x.rbf');

  assert.deepEqual(differencesOf(changed).sort(), ['External path', 'Overwrite', 'Reboot', 'Tangle']);
  assert.deepEqual(detailOf(changed, 'Overwrite'), ['− No', '+ Yes']);
  // Only what the file is, not how it is installed, gives each version its own download.
  assert.equal(changed.downloadUrl, 'https://example.com/db/x.rbf');
  assert.equal(nodeAt(comparison, 'y.rbf').comparison.status, 'same');
});

test('tags are compared by name, whatever their numbers; those that differ come first, and on their own beside the other differences', async () => {
  const comparison = await compare([
    database('old', {
      tag_dictionary: { arcade: 0, console: 1, cheats: 2 },
      files: { 'same.rbf': { hash: 'a', size: 1, tags: [0, 1] }, 'x.rbf': { hash: 'a', size: 1, tags: [0, 1, 2] } },
      folders: { cores: { tags: [1] } },
    }),
    database('new', {
      tag_dictionary: { cheats: 0, beta: 1, Arcade: 2, console: 3 },
      files: { 'same.rbf': { hash: 'a', size: 1, tags: [3, 2] }, 'x.rbf': { hash: 'a', size: 1, tags: ['console', 1, 2] } },
      folders: { cores: { tags: [3, 0] } },
    }),
  ]);

  assert.equal(nodeAt(comparison, 'same.rbf').comparison.status, 'same');
  assert.deepEqual(tagsOf(nodeAt(comparison, 'same.rbf')), ['arcade', 'console']);
  const changed = nodeAt(comparison, 'x.rbf');
  assert.equal(changed.comparison.status, 'changed');
  assert.deepEqual(differencesOf(changed), []);
  assert.deepEqual(tagsOf(changed), ['− cheats', '+ beta', 'arcade', 'console']);
  assert.deepEqual(tagsOf(nodeAt(comparison, 'cores')), ['+ cheats', 'console']);
  const differingTagsOf = (path) => tagsOf({ primaryFields: nodeAt(comparison, path).comparison.tagDifferences });
  assert.deepEqual(['same.rbf', 'x.rbf', 'cores'].map(differingTagsOf), [[], ['− cheats', '+ beta'], ['+ cheats']]);
  // The tooltip's number is each database's.
  const [cheats, , arcade] = changed.primaryFields[0].value;
  assert.equal(cheats.rawLabel, '2');
  assert.equal(arcade.rawLabel, '0 in old, 2 in new');
  assert.equal(new Set(changed.primaryFields[0].value.map(({ id }) => id)).size, 4);
});

test('the names a dictionary gives one number are one tag, also for a database that has only some of them', async () => {
  const comparison = await compare([
    database('old', { tag_dictionary: { megadrive: 0, genesis: 0 }, files: { 'x.md': { hash: 'a', size: 1, tags: [0] } } }),
    database('new', { tag_dictionary: { genesis: 5, snes: 6 }, files: { 'x.md': { hash: 'a', size: 1, tags: [5] } } }),
    database('third', { files: { 'x.md': { hash: 'a', size: 1, tags: ['Mega_Drive', 'snes'] } } }),
  ]);

  assert.deepEqual(tagsOf(nodeAt(comparison, 'x.md')), ['C snes', 'megadrive / genesis']);
});

test('an entry without tags in one database differs from one with tags', async () => {
  const comparison = await compare([
    files({ 'x.rbf': { hash: 'a', size: 1 } }),
    files({ 'x.rbf': { hash: 'a', size: 1, tags: ['arcade'] } }),
  ]);

  assert.equal(nodeAt(comparison, 'x.rbf').comparison.status, 'changed');
  assert.deepEqual(tagsOf(nodeAt(comparison, 'x.rbf')), ['+ arcade']);
});

test('a URL that only changes its commit, or its base_files_url, does not make a file differ', async () => {
  const url = (commit) => `https://raw.githubusercontent.com/owner/repo/${commit}/x.rbf`;
  const comparison = await compare([
    database('db', { base_files_url: 'https://one.example/', files: { 'own.rbf': { hash: 'a', size: 1, url: url(COMMIT_ONE) }, 'base.rbf': { hash: 'a', size: 1 } } }),
    database('db', { base_files_url: 'https://two.example/', files: { 'own.rbf': { hash: 'a', size: 1, url: url(COMMIT_TWO) }, 'base.rbf': { hash: 'a', size: 1 } } }),
  ]);

  assert.deepEqual(rowsOf(comparison.filesystemTree), ['= base.rbf', '= own.rbf']);
  // The details still tell them apart.
  assert.deepEqual(detailOf(nodeAt(comparison, 'own.rbf'), 'Download URL'), [`− ${url(COMMIT_ONE)}`, `+ ${url(COMMIT_TWO)}`]);
  assert.deepEqual(detailOf(nodeAt(comparison, 'base.rbf'), 'Download URL'), ['− https://one.example/base.rbf', '+ https://two.example/base.rbf']);
});

test('a URL to somewhere else is a difference, and so is another commit without a hash to compare', async () => {
  const url = (commit, name = 'x.rbf') => `https://raw.githubusercontent.com/owner/repo/${commit}/${name}`;
  const comparison = await compare([
    files({ 'moved.rbf': { hash: 'a', size: 1, url: url(COMMIT_ONE) }, 'unhashed.rbf': { size: 1, url: url(COMMIT_ONE) }, 'own.rbf': { hash: 'a', size: 1 } }),
    files({ 'moved.rbf': { hash: 'a', size: 1, url: url(COMMIT_ONE, 'y.rbf') }, 'unhashed.rbf': { size: 1, url: url(COMMIT_TWO) }, 'own.rbf': { hash: 'a', size: 1, url: url(COMMIT_ONE) } }),
  ]);

  assert.deepEqual(differencesOf(nodeAt(comparison, 'moved.rbf')), ['Download URL']);
  assert.deepEqual(differencesOf(nodeAt(comparison, 'unhashed.rbf')), ['Download URL']);
  assert.equal(nodeAt(comparison, 'unhashed.rbf').downloadUrl, null);
  // Where its URL comes from only explains the difference.
  assert.deepEqual(differencesOf(nodeAt(comparison, 'own.rbf')), ['Download URL']);
  assert.deepEqual(detailOf(nodeAt(comparison, 'own.rbf'), 'URL source'), ['− Derived from `base_files_url`', '+ Explicit `url` field']);
});

test('a folder that only one database lists, and the other needs, says so', async () => {
  const comparison = await compare([
    database('old', { files: { 'a/x.txt': { hash: 'x', size: 1 }, 'b/y.txt': { hash: 'y', size: 1 } }, folders: { a: {} } }),
    database('new', { files: { 'a/x.txt': { hash: 'x', size: 1 }, 'b/y.txt': { hash: 'y', size: 1 } } }),
  ]);

  assert.deepEqual(rowsOf(comparison.filesystemTree), ['≠ a', '  = x.txt', '= b', '  = y.txt']);
  assert.deepEqual(differencesOf(nodeAt(comparison, 'a')), ['Role']);
  assert.deepEqual(detailOf(nodeAt(comparison, 'a'), 'Role'), ['− Listed folder', '+ Implicit parent folder']);
  // Implied by both, it is as in a database shown alone.
  assert.equal(detailOf(nodeAt(comparison, 'b'), 'Role'), 'Implicit parent folder');
});

test('paths that differ only in letter case are one entry, and their name is the difference', async () => {
  const comparison = await compare([
    database('old', { files: { 'Games/Mario.nes': { hash: 'm', size: 1 } }, folders: { Games: {} } }),
    database('new', { files: { 'games/mario.nes': { hash: 'm', size: 1 } }, folders: { games: {} } }),
  ]);

  assert.deepEqual(rowsOf(comparison.filesystemTree), ['≠ Games', '  ≠ Mario.nes']);
  assert.deepEqual(detailOf(nodeAt(comparison, 'Games/Mario.nes'), 'Name'), ['− Mario.nes', '+ mario.nes']);
});

test('names one database has twice, in different letter case, are matched as they are written', async () => {
  const comparison = await compare([
    files({ 'README.txt': { hash: 'a', size: 1 }, 'readme.txt': { hash: 'b', size: 1 } }),
    files({ 'readme.txt': { hash: 'b', size: 1 } }),
  ]);

  assert.deepEqual(rowsOf(comparison.filesystemTree).sort(), ['= readme.txt', '− README.txt'].sort());
});

test('a file where another database has a folder is an entry of its own', async () => {
  const comparison = await compare([
    database('old', { files: { 'games/x': { hash: 'a', size: 1 } }, folders: { games: {} } }),
    database('new', { files: { 'games/x/y.rom': { hash: 'b', size: 1 } }, folders: { games: {}, 'games/x': {} } }),
  ]);

  assert.deepEqual(rowsOf(comparison.filesystemTree), ['= games', '  + x', '    + y.rom', '  − x']);
});

function archive({ hash = 'z', commit = COMMIT_ONE, description = 'Cheats', summaryFiles = {}, ...content } = {}) {
  return {
    description,
    format: 'zip',
    extract: 'selective',
    target_folder: 'cheats/',
    archive_file: { url: `https://raw.githubusercontent.com/owner/repo/${commit}/cheats.zip`, size: 10, hash },
    summary_inline: { files: summaryFiles, folders: {} },
    ...content,
  };
}

const summaryFile = (name, hash) => ({ arc_id: 'cheats', arc_at: name, size: 3, hash });

test('archives are compared by id: their description, and what they hold', async () => {
  const comparison = await compare([
    database('old', {
      archives: {
        cheats: archive({ summaryFiles: { 'cheats/a.zip': summaryFile('a.zip', 'a'), 'cheats/b.zip': summaryFile('b.zip', 'b') } }),
        gone: archive({ description: 'Gone' }),
        same: archive({ description: 'Same' }),
      },
    }),
    database('new', {
      archives: {
        cheats: archive({ hash: 'zz', commit: COMMIT_TWO, summaryFiles: { 'cheats/b.zip': summaryFile('b.zip', 'b2'), 'cheats/c.zip': summaryFile('c.zip', 'c') } }),
        same: archive({ description: 'Same', commit: COMMIT_TWO }),
      },
    }),
  ]);

  assert.deepEqual(
    comparison.archiveViews.map((view) => [view.title, markOf(view.comparison), differencesOf(view)]),
    [['cheats', '≠', ['MD5 HASH']], ['gone', '−', []], ['same', '=', []]],
  );
  const [cheats] = comparison.archiveViews;
  assert.deepEqual(rowsOf(cheats.tree), ['= cheats', '  − a.zip', '  ≠ b.zip', '  + c.zip']);
  assert.deepEqual(tallyOf(cheats.comparison.inside), { total: 4, same: 1, changed: 1, '−': 1, '+': 1 });
  assert.deepEqual(tallyOf(comparison.summary.archives), { total: 3, same: 1, changed: 1, '−': 1 });
  // The files of the archives count among all the files.
  assert.deepEqual(tallyOf(comparison.summary.files), { total: 3, same: 0, changed: 1, '−': 1, '+': 1 });
});

test('issues are listed once, with the databases that have them when others do not', async () => {
  const comparison = await compare([
    database('old', { files: { '../outside.txt': { hash: 'a', size: 1 }, 'x.rbf': { size: 1 } } }),
    database('new', { files: { '../outside.txt': { hash: 'a', size: 1 }, '/absolute.txt': { hash: 'b', size: 1 } } }),
  ]);

  const marked = comparison.issues.map(({ context, group }) => [context, group?.mark ?? '']);
  assert.equal(marked.filter(([context, mark]) => context === '../outside.txt' && mark === '').length, 1);
  assert.ok(marked.some(([context, mark]) => context === '/absolute.txt' && mark === '+'));
  assert.equal(new Set(comparison.issues.map(({ id }) => id)).size, comparison.issues.length);
  assert.ok(onlyDifferences(comparison).issues.length < comparison.issues.length);
  assert.ok(onlyDifferences(comparison).issues.every(({ group }) => group));
});

test('only the differences, with the folders and archives that hold them', async () => {
  const comparison = await compare([
    database('old', {
      files: { 'a/b/x.txt': { hash: 'x', size: 1 }, 'a/b/y.txt': { hash: 'y', size: 1 }, 'c/z.txt': { hash: 'z', size: 1 } },
      folders: { a: {}, 'a/b': {}, c: {} },
      archives: { cheats: archive({ summaryFiles: { 'cheats/a.zip': summaryFile('a.zip', 'a'), 'cheats/b.zip': summaryFile('b.zip', 'b') } }), same: archive() },
    }),
    database('new', {
      files: { 'a/b/x.txt': { hash: 'X2', size: 1 }, 'a/b/y.txt': { hash: 'y', size: 1 }, 'c/z.txt': { hash: 'z', size: 1 }, 'd/e/w.txt': { hash: 'w', size: 1 } },
      folders: { a: {}, 'a/b': {}, c: {}, d: {}, 'd/e': {} },
      archives: { cheats: archive({ summaryFiles: { 'cheats/a.zip': summaryFile('a.zip', 'a') } }), same: archive() },
    }),
  ]);
  const differences = onlyDifferences(comparison);

  assert.deepEqual(rowsOf(differences.filesystemTree), ['= a', '  = b', '    ≠ x.txt', '+ d', '  + e', '    + w.txt']);
  // An archive that holds other files is the same archive: how many its summary has is told inside it.
  assert.deepEqual(differences.archiveViews.map(({ title, comparison: { status } }) => [title, status]), [['cheats', 'same']]);
  assert.deepEqual(rowsOf(differences.archiveViews[0].tree), ['= cheats', '  − b.zip']);
  // The counts stay those of everything.
  assert.equal(differences.summary, comparison.summary);
});

// The rows of a comparison's trees, and of each of its archives, which come first by their title.
const archivesOf = (comparison) => comparison.archiveViews.map(({ title, comparison: entry, tree }) => [`${markOf(entry)} ${title}`, ...rowsOf(tree)]);

test('of what both databases have, only what is modified, or only what is the same, with the folders and archives that hold it', async () => {
  const comparison = await compare([
    database('old', {
      files: {
        'a/b/changed.txt': { hash: 'x', size: 1 },
        'a/b/same.txt': { hash: 'y', size: 1 },
        'a/gone.txt': { hash: 'g', size: 1 },
        'c/same.txt': { hash: 'z', size: 1 },
        'd/tagged.txt': { hash: 't', size: 1, tags: ['one'] },
      },
      folders: { a: {}, 'a/b': {}, c: { tags: ['mine'] }, d: {}, empty: {} },
      archives: {
        changed: archive({ summaryFiles: { 'cheats/a.zip': summaryFile('a.zip', 'a') } }),
        holds: archive({ summaryFiles: { 'cheats/a.zip': summaryFile('a.zip', 'a'), 'cheats/b.zip': summaryFile('b.zip', 'b') } }),
        same: archive(),
        less: archive({ summaryFiles: { 'cheats/a.zip': summaryFile('a.zip', 'a') } }),
      },
    }),
    database('new', {
      files: {
        'a/b/changed.txt': { hash: 'X2', size: 1 },
        'a/b/same.txt': { hash: 'y', size: 1 },
        'a/b/new.txt': { hash: 'n', size: 1 },
        'c/same.txt': { hash: 'z', size: 1 },
        'd/tagged.txt': { hash: 't', size: 1, tags: ['two'] },
        'e/new.txt': { hash: 'n', size: 1 },
      },
      folders: { a: {}, 'a/b': {}, c: { tags: ['yours'] }, d: {}, e: {}, empty: {} },
      archives: {
        changed: archive({ hash: 'zz', summaryFiles: { 'cheats/a.zip': summaryFile('a.zip', 'a') } }),
        holds: archive({ summaryFiles: { 'cheats/a.zip': summaryFile('a.zip', 'a2'), 'cheats/b.zip': summaryFile('b.zip', 'b') } }),
        same: archive(),
        less: archive(),
      },
    }),
  ]);
  const [modified, same] = [onlyModified(comparison), onlySame(comparison)];

  // What only one has is in neither, and a folder can be there for what it holds, or for its own tags.
  assert.deepEqual(rowsOf(modified.filesystemTree), ['= a', '  = b', '    ≠ changed.txt', '≠ c', '= d', '  ≠ tagged.txt']);
  // A folder that is the same but holds nothing that is, as d, would look empty; an empty one is the same.
  assert.deepEqual(rowsOf(same.filesystemTree), ['= a', '  = b', '    = same.txt', '≠ c', '  = same.txt', '= empty']);
  // So it is with archives: the listing of `less` has nothing in both.
  assert.deepEqual(archivesOf(modified), [['≠ changed'], ['= holds', '= cheats', '  ≠ a.zip']]);
  assert.deepEqual(archivesOf(same), [['≠ changed', '= cheats', '  = a.zip'], ['= holds', '= cheats', '  = b.zip'], ['= same']]);

  // They count what is shown inside them, at every level, and nothing else.
  assert.deepEqual(tallyOf(nodeAt(comparison, 'a').comparison.inside), { total: 5, same: 2, changed: 1, '−': 1, '+': 1 });
  assert.deepEqual(tallyOf(nodeAt(modified, 'a').comparison.inside), { total: 1, same: 0, changed: 1 });
  assert.deepEqual(tallyOf(nodeAt(modified, 'c').comparison.inside), { total: 0, same: 0, changed: 0 });
  assert.deepEqual(tallyOf(nodeAt(same, 'a').comparison.inside), { total: 1, same: 1, changed: 0 });
  assert.equal(describeTally(nodeAt(same, 'a').comparison.inside), '');
  assert.deepEqual(tallyOf(modified.archiveViews[1].comparison.inside), { total: 1, same: 0, changed: 1 });
  // An entry says of itself what it always did. One that is there only for what it holds leaves what differs in
  // it to its details. The counts of the databases stay those of everything.
  assert.equal(nodeAt(modified, 'a/b/changed.txt'), nodeAt(comparison, 'a/b/changed.txt'));
  assert.equal(nodeAt(modified, 'c').comparison.tagDifferences, nodeAt(comparison, 'c').comparison.tagDifferences);
  assert.deepEqual([nodeAt(same, 'c').comparison.tagDifferences, tagsOf(nodeAt(same, 'c'))], [[], ['− mine', '+ yours']]);
  const [changed] = same.archiveViews;
  assert.deepEqual([differencesOf(changed), detailOf(changed, 'MD5 HASH')], [[], ['− z', '+ zz']]);
  for (const { summary } of [modified, same]) {
    assert.equal(summary, comparison.summary);
  }
});

test('of what is modified, only the files, or only the folders, with the folders and archives that hold them', async () => {
  // Two versions of a database: the second one's folders have lost a tag, and its files changed.
  const version = (hash, tags) => {
    const listing = (files, folders = {}) => archive({ summary_inline: { files, folders } });
    return database('db', {
      files: { 'docs/readme.txt': { hash, size: 1 }, 'games/CoCo2/boot.rom': { hash, size: 1 }, 'games/NES/same.txt': { hash: 's', size: 1 } },
      folders: { docs: {}, games: {}, 'games/3DO': { tags }, 'games/CoCo2': { tags }, 'games/NES': {}, 'games/NES/saves': { tags } },
      archives: {
        file: { ...listing({ 'cheats/a.zip': summaryFile('a.zip', hash) }), archive_file: { url: 'https://example.com/file.zip', size: 10, hash } },
        folder: listing({ 'cheats/b.zip': summaryFile('b.zip', 'b') }, { cheats: { arc_id: 'folder', tags } }),
        own: archive({ hash, summaryFiles: { 'cheats/c.zip': summaryFile('c.zip', 'c') } }),
      },
    });
  };
  const [first, second] = [version('x', ['computer']), version('x2', [])];
  const comparison = await compare([first, second]);
  const [files, folders] = [onlyModified(comparison, 'file'), onlyModified(comparison, 'folder')];

  assert.deepEqual(rowsOf(onlyModified(comparison).filesystemTree), [
    ...['= docs', '  ≠ readme.txt'],
    ...['= games', '  ≠ 3DO', '  ≠ CoCo2', '    ≠ boot.rom', '  = NES', '    ≠ saves'],
  ]);
  assert.deepEqual(rowsOf(files.filesystemTree), ['= docs', '  ≠ readme.txt', '= games', '  ≠ CoCo2', '    ≠ boot.rom']);
  assert.deepEqual(rowsOf(folders.filesystemTree), ['= games', '  ≠ 3DO', '  ≠ CoCo2', '  = NES', '    ≠ saves']);
  // An archive is neither: one is there only when it holds some.
  assert.deepEqual(archivesOf(onlyModified(comparison)).map(([title]) => title), ['≠ file', '= folder', '≠ own']);
  assert.deepEqual(archivesOf(files), [['≠ file', '= cheats', '  ≠ a.zip']]);
  assert.deepEqual(archivesOf(folders), [['= folder', '≠ cheats']]);

  // They count what is shown inside them.
  const countIn = (view) => tallyOf(nodeAt(view, 'games').comparison.inside);
  assert.deepEqual([countIn(onlyModified(comparison)), countIn(files), countIn(folders)], [4, 1, 3].map((changed) => ({ total: changed, same: 0, changed })));

  // Among the files, a folder that is modified too is there for those it holds: its details say what differs in it.
  const tagsLost = nodeAt(comparison, 'games/CoCo2').comparison.tagDifferences;
  assert.deepEqual([tagsLost.length, nodeAt(files, 'games/CoCo2').comparison.tagDifferences, tagsOf(nodeAt(files, 'games/CoCo2'))], [1, [], ['− computer']]);
  assert.equal(nodeAt(folders, 'games/CoCo2').comparison.tagDifferences, tagsLost);
  assert.deepEqual([differencesOf(files.archiveViews[0]), detailOf(files.archiveViews[0], 'MD5 HASH')], [[], ['− x', '+ x2']]);

  // Of four databases, two of which have them all.
  const several = await compare([first, second, database('three'), database('four')]);
  const [filesOfTwo, foldersOfTwo] = [onlyModified(several, 'file'), onlyModified(several, 'folder')];
  assert.deepEqual(rowsOf(filesOfTwo.filesystemTree), ['AB docs', '  AB readme.txt', 'AB games', '  AB CoCo2', '    AB boot.rom']);
  assert.deepEqual(rowsOf(foldersOfTwo.filesystemTree), ['AB games', '  AB 3DO', '  AB CoCo2', '  AB NES', '    AB saves']);
  assert.deepEqual([filesOfTwo, foldersOfTwo].map((view) => tallyOf(nodeAt(view, 'games').comparison.inside)), [{ total: 1, same: 0, changed: 0, AB: 1 }, { total: 3, same: 0, changed: 0, AB: 3 }]);
  assert.deepEqual([filesOfTwo, foldersOfTwo].map((view) => nodeAt(view, 'games/CoCo2').comparison.tagDifferences.length), [0, 1]);
});

test('of more databases, what some of them have is modified when it differs among those, and only what they all have alike is the same', async () => {
  const alike = { hash: 's', size: 1 };
  const versions = (path, ...hashes) => hashes.map((hash) => (hash ? { [path]: { hash, size: 1 } } : {}));
  // In all four, in the first three, in two alike and in two not alike, and in one.
  const paths = [
    versions('f/all.txt', '1', '2', '1', '1'),
    versions('f/three.txt', '1', '1', '2'),
    versions('f/pair.txt', 's', 's'),
    versions('f/in/pair.txt', '', '', '1', '2'),
    versions('f/own.txt', '', '', '', '1'),
  ];
  const comparison = await compare(
    ['one', 'two', 'three', 'four'].map((dbId, index) =>
      database(dbId, { files: Object.assign({ 'g/same.txt': alike }, ...paths.map((files) => files[index])), folders: { f: {}, 'f/in': {}, g: {} } }),
    ),
  );
  const modified = onlyModified(comparison);
  assert.deepEqual(rowsOf(modified.filesystemTree), ['= f', '  = in', '    CD pair.txt', '  ≠ all.txt', '  ABC three.txt']);
  // Counted by the databases that have it, in the order of the whole comparison.
  assert.deepEqual(nodeAt(comparison, 'f').comparison.inside.partial.map(({ group, count }) => [group.mark, count]), [['D', 1], ['AB', 1], ['CD', 1], ['ABC', 1]]);
  assert.deepEqual(nodeAt(modified, 'f').comparison.inside.partial.map(({ group, count }) => [group.mark, count]), [['CD', 1], ['ABC', 1]]);
  assert.deepEqual(tallyOf(nodeAt(modified, 'f').comparison.inside), { total: 3, same: 0, changed: 1, CD: 1, ABC: 1 });

  assert.deepEqual(rowsOf(onlySame(comparison).filesystemTree), ['= g', '  = same.txt']);
});

test('the issues that every database has show with what is the same, and the others with what differs', async () => {
  const comparison = await compare([files({ '../outside.txt': { hash: 'a', size: 1 } }), files({ '../outside.txt': { hash: 'a', size: 1 }, '/absolute.txt': { hash: 'b', size: 1 } })]);
  const contexts = ({ issues }) => [...new Set(issues.map(({ context }) => context))];
  assert.deepEqual(contexts(comparison), ['../outside.txt', 'folders', '/absolute.txt']);
  assert.deepEqual(contexts(onlySame(comparison)), ['../outside.txt', 'folders']);
  assert.deepEqual(contexts(onlyModified(comparison)), ['/absolute.txt']);
  assert.equal(onlySame(comparison).issues.length + onlyDifferences(comparison).issues.length, comparison.issues.length);
});

test('a list with nothing to show says why', async () => {
  const [one, two, three] = [files({ 'x.txt': { hash: 'a', size: 1 } }), files({ 'x.txt': { hash: 'b', size: 1 } }), files({ 'x.txt': { hash: 'a', size: 1 }, 'y.txt': { hash: 'a', size: 1 } })];
  const [equal, different, added, many] = await Promise.all([compare([one, one]), compare([one, two]), compare([one, three]), compare([one, two, three])]);
  const reason = (comparison, show) => describeNothingShown(comparison, show, buildShownComparison(comparison, show).archiveViews);
  const reasons = (comparison, ...shown) => shown.map((show) => reason(comparison, show).files);

  const modified = ['modified', 'modified-files', 'modified-folders'];
  assert.deepEqual(reasons(equal, 'differences', ...modified), Array(4).fill('The compared databases have the same files and folders.'));
  // There are others, that only one of them has.
  assert.deepEqual(reasons(added, ...modified), [
    'The files and folders that the compared databases share are the same.',
    'The files that the compared databases share are the same.',
    'The folders that the compared databases share are the same.',
  ]);
  assert.deepEqual(reasons(different, 'same'), ['Nothing here is the same in both databases.']);
  assert.deepEqual(reasons(many, 'same'), ['Nothing here is the same in all the databases.']);
  assert.deepEqual(
    ['differences', ...modified, 'same'].map((show) => reason(different, show).issues),
    [...Array(4).fill('The compared databases have the same issues and warnings.'), 'Nothing here is the same in both databases.'],
  );
});

test('a list with nothing to show says when it is all inside archives, which the table counts', async () => {
  // Nothing outside the archive differs. Inside it, a file and a folder may, or one of them may be of one only.
  const holding = ({ hash = 'a', tags = [], more = {}, ...own } = {}) =>
    database('db', {
      files: { 'x.txt': { hash: 'a', size: 1 } },
      archives: {
        cheats: archive({ ...own, summary_inline: { files: { 'cheats/a.zip': summaryFile('a.zip', hash), ...more }, folders: { cheats: { arc_id: 'cheats', tags } } } }),
      },
    });
  const reasonsOf = async (one, two) => {
    const comparison = await compare([holding(one), holding(two)]);
    return ['differences', 'modified', 'modified-files', 'modified-folders'].map((show) => describeNothingShown(comparison, show, buildShownComparison(comparison, show).archiveViews).files);
  };

  assert.deepEqual(await reasonsOf({}, { hash: 'b', tags: ['cheats'] }), [
    'The files and folders that differ are all inside archives.',
    'The modified files and folders are all inside archives.',
    'The modified files are all inside archives.',
    'The modified folders are all inside archives.',
  ]);
  // Its file alone: no folder differs anywhere, but not everything is the same.
  assert.deepEqual(await reasonsOf({}, { hash: 'b' }), [
    'The files and folders that differ are all inside archives.',
    'The modified files and folders are all inside archives.',
    'The modified files are all inside archives.',
    'The folders that the compared databases share are the same.',
  ]);
  // Its folder alone.
  assert.deepEqual(await reasonsOf({}, { tags: ['cheats'] }), [
    'The files and folders that differ are all inside archives.',
    'The modified files and folders are all inside archives.',
    'The files that the compared databases share are the same.',
    'The modified folders are all inside archives.',
  ]);
  // A file that only one has.
  assert.deepEqual(await reasonsOf({}, { more: { 'cheats/b.zip': summaryFile('b.zip', 'b') } }), [
    'The files and folders that differ are all inside archives.',
    'The files and folders that the compared databases share are the same.',
    'The files that the compared databases share are the same.',
    'The folders that the compared databases share are the same.',
  ]);
  // The archive itself, with the same inside.
  assert.deepEqual(await reasonsOf({}, { description: 'Others' }), Array(4).fill('The compared databases have the same files and folders.'));
});

test('a database compared with itself has no differences', async () => {
  const db = database('db', { files: { 'a/x.txt': { hash: 'x', size: 1, tags: ['one'] } }, folders: { a: {} }, archives: { cheats: archive() } });
  const comparison = await compare([db, db]);

  assert.deepEqual(Object.values(comparison.summary).map(({ total, same }) => [total, same]), [[1, 1], [1, 1], [1, 1]]);
  assert.deepEqual(onlyDifferences(comparison).filesystemTree.children, []);
  assert.deepEqual(onlyDifferences(comparison).archiveViews, []);
  assert.equal(describeTally(comparison.summary.files), '');
});

test('both databases get the same FILTER before they are compared', async () => {
  const content = (hash) => ({ files: { 'arcade.rbf': { hash, size: 1, tags: ['arcade'] }, 'console.rbf': { hash, size: 1, tags: ['console'] } } });
  const comparison = await compare([database('old', content('a')), database('new', content('b'))], 'arcade');

  assert.deepEqual(rowsOf(comparison.filesystemTree), ['≠ arcade.rbf']);
  assert.equal(comparison.isFiltering, true);
  assert.equal(comparison.hasFilterError, false);
});

test('four databases are compared with a letter each, and every group of them has its own mark and colors', async () => {
  const comparison = await compare([
    database('one', { files: { 'all.txt': { hash: 'a', size: 1 }, 'x.txt': { hash: 'x', size: 1 }, 'some.txt': { hash: 's', size: 1 } } }),
    database('two', { files: { 'all.txt': { hash: 'b', size: 1 }, 'x.txt': { hash: 'x', size: 1 }, 'some.txt': { hash: 's2', size: 1, tags: ['beta'] } } }),
    database('three', { files: { 'all.txt': { hash: 'a', size: 1 }, 'x.txt': { hash: 'x', size: 1 }, 'some.txt': { hash: 's', size: 1 } } }),
    database('four', { files: { 'all.txt': { hash: 'c', size: 1 }, 'x.txt': { hash: 'x', size: 1 }, 'mine.txt': { hash: 'm', size: 1 } } }),
  ]);

  assert.deepEqual(comparison.sides.map(({ mark }) => mark), ['A', 'B', 'C', 'D']);
  assert.deepEqual(rowsOf(comparison.filesystemTree), ['≠ all.txt', 'D mine.txt', 'ABC some.txt', '= x.txt']);
  assert.deepEqual(detailOf(nodeAt(comparison, 'all.txt'), 'MD5 HASH'), ['AC a', 'B b', 'D c']);
  // Missing from one of them, an entry can differ among the others too.
  const some = nodeAt(comparison, 'some.txt');
  assert.deepEqual(detailOf(some, 'MD5 HASH'), ['AC s', 'B s2']);
  assert.deepEqual(differencesOf(some), ['MD5 HASH']);
  assert.deepEqual(tagsOf(some), ['B beta']);
  assert.equal(some.comparison.group.label, 'one, two and three');

  assert.deepEqual(comparison.sides[3].group.colors, {
    '--diff-row': 'var(--side-d-row)',
    '--diff': 'var(--side-d)',
    '--on-diff': 'var(--on-side-d)',
  });
  // Several databases show a stripe of each one's color.
  const [{ group: first }] = nodeAt(comparison, 'all.txt').comparison.differences[0].versions;
  assert.equal(first.colors['--diff'], 'linear-gradient(90deg, var(--side-a) 0% 50%, var(--side-c) 50% 100%)');
  assert.deepEqual(tallyOf(comparison.summary.files), { total: 4, same: 1, changed: 1, D: 1, ABC: 1 });
});

test('entries that some of several databases have, with the same tags in each, say whose tags they are', async () => {
  const comparison = await compare([
    database('one', { files: { 'x.txt': { hash: 'x', size: 1, tags: ['beta'] } } }),
    database('two', { files: { 'x.txt': { hash: 'x', size: 1 }, 'y.txt': { hash: 'y', size: 1, tags: ['beta'] } } }),
    database('three', { files: { 'y.txt': { hash: 'y', size: 1 } } }),
  ]);

  assert.deepEqual(rowsOf(comparison.filesystemTree), ['AB x.txt', 'BC y.txt']);
  assert.deepEqual(tagsOf(nodeAt(comparison, 'x.txt')), ['A beta']);
  assert.deepEqual(tagsOf(nodeAt(comparison, 'y.txt')), ['B beta']);
});

test('databases with the same db_id are told apart by their place', () => {
  assert.deepEqual(describeSides(['jtcores', 'jtcores']).map(({ name, dbId }) => [name, dbId]), [
    ['jtcores (first)', 'jtcores'],
    ['jtcores (second)', 'jtcores'],
  ]);
  assert.deepEqual(describeSides(['a', 'b', 'a']).map(({ name }) => name), ['a (first)', 'b', 'a (third)']);
  assert.deepEqual(nameDatabases(['a', 'b', 'a']), ['a (first)', 'b', 'a (third)']);
  // Any number of databases, as combined ones, whose db_ids are all different.
  assert.deepEqual(nameDatabases(['a', 'b', 'c', 'd', 'e', 'f']), ['a', 'b', 'c', 'd', 'e', 'f']);
});

// The versions of a field as the page shows them: what they share, and [what changed].
const partsOf = (kind, ...values) =>
  markChangedParts(values.map((value) => ({ group: null, field: { kind, value } }))).map(({ parts }) => parts && `${parts.start}[${parts.changed}]${parts.end}`);

test('the versions of a long value show which part of it changed, in whole words', () => {
  assert.deepEqual(partsOf('url', 'https://x.com/v1/a.zip', 'https://x.com/v2/a.zip'), ['https://x.com/[v1]/a.zip', 'https://x.com/[v2]/a.zip']);
  // Not "/a[1]b/" and "/a[2]b/": a commit or a hash that shares some letters is another one.
  assert.deepEqual(partsOf('url', 'https://x.com/a1b/a.zip', 'https://x.com/a2b/a.zip'), ['https://x.com/[a1b]/a.zip', 'https://x.com/[a2b]/a.zip']);
  // Something added is all there is to one version, and nothing to the other.
  assert.deepEqual(partsOf('code', 'games/snes', 'games/snes/hacks'), ['games/snes[]', 'games/snes[/hacks]']);
  // Words both versions repeat are not counted twice.
  assert.deepEqual(partsOf('code', 'a/a', 'a/a/a'), ['a/a[]', 'a/a[/a]']);
  // The same for more than two.
  assert.deepEqual(partsOf('url', 'x/1/z', 'x/2/z', 'x/3/w/z'), ['x/[1]/z', 'x/[2]/z', 'x/[3/w]/z']);
});

test('a value with nothing in common with the others, or that is short or a list, is all of it the difference', () => {
  assert.deepEqual(partsOf('code', '498febb04bd9', '6d099d88d1c0'), [null, null]);
  assert.deepEqual(partsOf(undefined, '6.0 KB', '5.8 KB'), [null, null]);
  assert.deepEqual(partsOf('code', ['a', 'b'], ['a', 'c']), [null, null]);
  assert.deepEqual(partsOf('url', 'https://x.com/a'), [null]);
});

test('the FILTER panel says how much is compared: all of it, what the filter leaves, or all of it when the filter is wrong', async () => {
  const databases = [
    database('old', { tag_dictionary: { arcade: 0 }, files: { 'a/x.txt': { hash: 'x', size: 1, tags: [0] }, 'a/y.txt': { hash: 'y', size: 1, tags: [] } }, folders: { a: {} } }),
    database('new', { tag_dictionary: { arcade: 0 }, files: { 'a/x.txt': { hash: 'x2', size: 1, tags: [0] }, 'a/z.txt': { hash: 'z', size: 1, tags: [] } }, folders: { a: {} } }),
  ];
  const copy = async (filter) => buildComparisonSummaryCopy(await compare(databases, filter));

  // A file both have counts once.
  assert.equal(await copy(''), 'Comparing the full databases: 3 files, 1 folders, 0 archives.');
  assert.equal(await copy('!arcade'), 'Comparing 2 files, 1 folders, and 0 archives for this filter.');
  assert.equal(await copy('arcade !arcade ('), 'The current filter is invalid, so the full databases are compared.');
});

test('two to four databases are compared, and never one alone', () => {
  assert.equal(MAX_COMPARED_DATABASES, 4);
  assert.deepEqual([0, 1, 2, 3, 4, 5].filter((count) => canCompareCount(count)), [2, 3, 4]);
  // As the page writes them.
  assert.equal(COMPARABLE_COUNT_IN_WORDS, 'two to four');
  assert.deepEqual([2, 3, 4].map(countInWords), ['two', 'three', 'four']);
});

test('the cards show the databases side by side, with what differs between them', async () => {
  const inspections = await Promise.all([
    inspect(database('db', { base_files_url: `https://example.com/${COMMIT_ONE}/`, tag_dictionary: { arcade: 0, old_tag: 1 }, files: { 'x.txt': { hash: 'x', size: 2048 } } })),
    inspect(database('db', { base_files_url: `https://example.com/${COMMIT_TWO}/`, tag_dictionary: { Arcade: 7 }, timestamp: 1720000000, files: { 'x.txt': { hash: 'x', size: 2048 } }, default_options: { filter: '!cheats' } })),
  ]);
  const shown = (options) => compareOverviews(inspections, options).map((fields) => fields.map(({ label }) => label));
  const differing = compareOverviews(inspections, { detailed: true }).map((fields) => fields.filter(({ differs }) => differs).map(({ label }) => label));

  // Options that differ always show; the rest, as in a database's card, with Detailed.
  assert.deepEqual(shown({ detailed: false }), Array(2).fill(['Version', 'Timestamp', 'Loaded from', 'Counts', 'Size', 'Default filter', 'Tag dictionary']));
  assert.deepEqual(shown({ detailed: true })[0], ['Version', 'Timestamp', 'Loaded from', 'Counts', 'Size', 'Linux', 'base_files_url', 'Default filter', 'Imported db_files', 'Tag dictionary']);
  // base_files_url only changes its commit.
  assert.deepEqual(differing, Array(2).fill(['Timestamp', 'Default filter', 'Tag dictionary']));
  const tags = compareOverviews(inspections, { detailed: false }).map((fields) => fields.at(-1).value);
  assert.deepEqual(tags, ['2 tags, 1 not in the other', '1 tag']);
  // A tag two of three databases have is not in all of them.
  const third = await inspect(database('third', { tag_dictionary: { arcade: 0, old_tag: 1, new_tag: 2 } }));
  const ofThree = compareOverviews([...inspections, third], { detailed: false }).map((fields) => fields.at(-1).value);
  assert.deepEqual(ofThree, ['2 tags, 1 not in all of them', '1 tag', '3 tags, 2 not in all of them']);
  // One that another database was read in place of says so.
  const standIn = { ...third, source: { ...third.source, requestedUrl: 'https://www.example.com/db.json', standInUrl: 'https://example.com/other.json' } };
  const [readFrom, ...others] = [standIn, third].map((inspection) => compareOverviews([inspection, inspection], { detailed: false })[0].find(({ label }) => label === 'Read from'));
  assert.deepEqual(readFrom, { label: 'Read from', value: 'https://example.com/other.json, since www.example.com does not let websites read its database', differs: false });
  assert.deepEqual(others, [undefined]);
});

const linux = (version, hash) => ({ linux: { version, hash, size: 1, url: `https://example.com/linux_${version}.7z` } });

test('the cards tell which Linux the databases install, whether it is the same one or not', async () => {
  // Each database's, marked when it is not the other's.
  const linuxOf = async (...contents) => {
    const inspections = await Promise.all(contents.map((content) => inspect(database('db', content))));
    return compareOverviews(inspections, { detailed: false }).map((fields) => {
      const field = fields.find(({ label }) => label === 'Linux');
      return field && `${field.differs ? '≠ ' : ''}${field.value}`;
    });
  };

  assert.deepEqual(await linuxOf(linux('261203', 'aa'), linux('250402', 'bb')), ['≠ 261203 · aa', '≠ 250402 · bb']);
  assert.deepEqual(await linuxOf(linux('261203', 'aa'), linux('261203', 'bb')), ['≠ 261203 · aa', '≠ 261203 · bb']);
  assert.deepEqual(await linuxOf(linux('261203', 'aa'), {}), ['≠ 261203 · aa', '≠ None']);
  assert.deepEqual(await linuxOf({ linux: {} }, {}), ['≠ Unnamed', '≠ None']);
  // A hash is the same in capitals.
  assert.deepEqual(await linuxOf(linux('261203', 'aa'), linux('261203', 'AA')), ['261203 · aa', '261203 · AA']);
  // Databases that install none have nothing to tell.
  assert.deepEqual(await linuxOf({}, {}), [undefined, undefined]);
});

test('when no file, folder or archive differs, the comparison says whether anything else does', async () => {
  const consoleFile = (hash) => ({ 'b.rom': { hash, size: 1, tags: [1] } });
  const same = { tag_dictionary: { arcade: 0, console: 1 }, files: { 'a/x.rbf': { hash: 'x', size: 1, tags: [0] }, ...consoleFile('b') }, folders: { a: {} }, ...linux('261203', 'aa') };
  const withFiles = (added) => ({ files: { ...same.files, ...added } });
  const said = async (first, second, filter = '') => {
    const inspections = await Promise.all([first, second].map((content) => inspect(database('db', { ...same, ...content }))));
    const comparison = compareDatabaseViews(inspections.map((inspection) => ({ dbId: 'db', view: applyInspectionFilter(inspection, filter) })));
    return describeEqualContent(comparison, compareOverviews(inspections, { detailed: false }));
  };

  assert.equal(await said({}, {}), 'Nothing differs between these databases.');
  assert.equal(await said({}, linux('250402', 'bb')), 'The files, folders and archives are the same. What differs: Linux.');
  assert.equal(
    await said({ timestamp: 1720000000, default_options: { filter: '!cheats' } }, { ...linux('250402', 'bb') }),
    'The files, folders and archives are the same. What differs: Timestamp, Linux and Default filter.',
  );
  // A database without a version is one of version 0, with an issue that says so.
  assert.equal(await said({ v: 0 }, { v: undefined }), 'The files, folders and archives are the same. What differs: Issues.');

  // Something they do not both have, or not alike, speaks for itself.
  assert.equal(await said({}, withFiles({ 'new.rbf': { hash: 'n', size: 1 } })), '');
  assert.equal(await said({}, withFiles(consoleFile('c'))), '');
  assert.equal(await said({}, { folders: { a: {}, empty: {} } }), '');

  // A FILTER says it of what it leaves, unless that is nothing: their counts are not of it.
  const changed = withFiles({ ...consoleFile('c'), 'c.rom': { hash: 'c', size: 1, tags: [1] } });
  assert.equal(await said({}, changed, 'arcade'), 'Nothing differs in what FILTER leaves of these databases.');
  assert.equal(await said({}, { ...changed, ...linux('250402', 'bb') }, 'arcade'), 'The files, folders and archives that FILTER leaves are the same. What differs: Linux.');
  const onlyConsole = { files: consoleFile('b'), folders: {} };
  assert.equal(await said(onlyConsole, onlyConsole, '!console'), '');
});

test('a comparison starts with the FILTER the user typed, never with a default', async () => {
  const inspection = await inspect(database('db', { default_options: { filter: '!cheats' } }));
  const loaded = { inspection, filterDefaults: NO_FILTER_DEFAULTS };
  const start = (filterInput) => startComparisonFilters({ databases: [loaded], filterInput, combinedFilters: NO_COMBINED_FILTERS });

  assert.deepEqual(start('!cheats'), { shared: UNSET_FILTER, overrides: {} });
  assert.deepEqual(start('  '), { shared: UNSET_FILTER, overrides: {} });
  assert.deepEqual(start('arcade'), { shared: { isSet: true, value: 'arcade' }, overrides: {} });
  assert.deepEqual(startComparisonFilters({ databases: [], filterInput: '', combinedFilters: NO_COMBINED_FILTERS }), { shared: UNSET_FILTER, overrides: {} });
});

test('a comparison keeps the own filters its databases would have combined', async () => {
  const [first, second] = await Promise.all([inspect(database('first')), inspect(database('second'))]);
  const fromList = (inspection, sectionFilter) => ({ inspection, filterDefaults: buildListEntryFilterDefaults({ sectionFilter }) });
  const combinedFilters = { shared: { isSet: true, value: 'arcade' }, overrides: { first: 'snes' } };

  assert.deepEqual(
    startComparisonFilters({ databases: [fromList(first, 'nes')], filterInput: 'nes', combinedFilters: NO_COMBINED_FILTERS }, [fromList(second, 'gba')]),
    { shared: UNSET_FILTER, overrides: { first: 'nes', second: 'gba' } },
  );
  // The user took out the one its list gave the second database.
  const combined = [{ inspection: first, filterDefaults: NO_FILTER_DEFAULTS }, fromList(second, 'gba')];
  assert.equal(startComparisonFilters({ databases: combined, filterInput: '', combinedFilters }), combinedFilters);
});

test('the link of a comparison names the databases that can be shared', () => {
  const from = (sourceKind, sourceLabel) => ({ inspection: { source: { sourceKind, sourceLabel } } });
  const filters = { shared: { isSet: true, value: 'arcade' }, overrides: { a: 'snes' } };

  assert.deepEqual(buildComparisonLink([from('url', 'https://a'), from('url', 'https://b')], filters, 'all'), {
    databases: ['https://a', 'https://b'],
    filter: filters.shared,
    overrides: {},
    compare: 'all',
  });
  assert.deepEqual(buildComparisonLink([from('upload', 'a.json'), from('url', 'https://b')], filters, 'differences'), {
    databases: ['https://b'],
    filter: filters.shared,
    overrides: {},
    compare: 'differences',
  });
});
