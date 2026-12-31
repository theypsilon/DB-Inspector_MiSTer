import assert from 'node:assert/strict';
import test from 'node:test';

import { loadDatabaseSourceFile } from '../../src/lib/database.js';
import { collectVisibleRowIds, findRowsHiding } from '../../src/lib/treeIndex.js';
import {
  TREE_OVERSCAN_PX,
  buildVirtualRowLayout,
  buildVirtualRows,
  estimateRowHeight,
  getMeasurementScrollDelta,
  getRowMeasurementKey,
  mergeMeasuredHeights,
  rowOutline,
  updateVirtualRowLayout,
} from '../../src/lib/treeLayout.js';
import { countRun, describeRun, findRunInView } from '../../src/lib/treeRuns.js';
import { buildArchivesIndex, buildComparison, buildFilesystemIndex, buildShownComparison } from '../../src/model/views.js';

const NONE = new Set();

const listed = (count, name) => Array.from({ length: count }, (_, index) => name(String(index).padStart(3, '0')));
// Files at these paths, each path the same in every database that has it.
const filesAt = (...paths) => Object.fromEntries(paths.flat().map((path) => [path, { hash: path, size: 1 }]));

async function inspect(dbId, database) {
  const json = { db_id: dbId, v: 1, timestamp: 1, base_files_url: 'https://example.com/', files: {}, folders: {}, ...database };
  return (await loadDatabaseSourceFile(new File([JSON.stringify(json)], 'db.json', { type: 'application/json' }))).inspection;
}

// The rows of databases compared as the page compares them. Without anything else, everything they hold.
async function compare(databases, { show = 'all', build = buildFilesystemIndex } = {}) {
  const loaded = await Promise.all(databases.map(async (database, index) => ({ inspection: await inspect(['one', 'two', 'three', 'four'][index], database) })));
  return build(buildShownComparison(buildComparison(loaded, { shared: { isSet: false, value: '' } }), show));
}

const nameOf = (index, rowId) => {
  const run = index.runs?.byId.get(rowId);
  const row = index.rowsById.get(rowId);
  return run ? `[${describeRun(run)}]` : row.type === 'archive' ? row.archive.title : row.node.name;
};
const runsOf = (index) => [...(index.runs?.byId.values() ?? [])].map(describeRun);
// The list as the page shows it, bars in brackets.
const list = (index, collapsedIds = NONE) => collectVisibleRowIds(index.rootIds, index.rowsById, collapsedIds, index.runs).map((rowId) => nameOf(index, rowId));
const rowNamed = (index, name) => [...index.rowsById.values()].find((row) => (row.archive?.title ?? row.node.name) === name);

test('four rows or more in a row that only the same database has are a run, with a bar before them; what others have too, or have different, ends it', async () => {
  const cores = listed(12, (number) => `cores/core_${number}.rbf`);
  // The fourth is in both, the ninth too, but not alike: three, four and three are left around them.
  const index = await compare([
    { files: { ...filesAt(cores), 'cores/core_008.rbf': { hash: 'older', size: 1 } } },
    { files: { ...filesAt(cores[3]), 'cores/core_008.rbf': { hash: 'newer', size: 1 } } },
  ]);
  assert.deepEqual(runsOf(index), ['4 files only in one']);
  assert.deepEqual(list(index), ['cores', ...listed(4, (number) => `core_${number}.rbf`), '[4 files only in one]', ...listed(12, (number) => `core_${number}.rbf`).slice(4)]);
  const [run] = index.runs.byId.values();
  assert.deepEqual([run.parentId, run.depth, run.endsLevel, run.group.mark], [rowNamed(index, 'cores').id, 1, false, '−']);

  // What is inside folders counts, and one row less is no run.
  assert.deepEqual(runsOf(await compare([{ files: filesAt('a/1.rbf', 'b/1.rbf') }, { files: filesAt('z.txt') }])), ['2 folders and 2 files only in one']);
  assert.deepEqual(runsOf(await compare([{ files: filesAt('a/1.rbf', 'b.rbf') }, { files: filesAt('z.txt') }])), []);
  // Neither is one entry alone, however much is inside: what is inside it is.
  const folder = await compare([{ files: filesAt(cores.slice(0, 12), 'top.txt') }, { files: filesAt('top.txt') }]);
  assert.deepEqual(list(folder), ['cores', '[12 files only in one]', ...listed(12, (number) => `core_${number}.rbf`), 'top.txt']);
  assert.equal([...folder.runs.byId.values()][0].endsLevel, true);
});

test('a run counts everything inside its folders and archives, and holds the runs that would be inside it', async () => {
  const folders = listed(3, (number) => `_Unstable/_Core ${number}`);
  const files = folders.flatMap((folder) => listed(12, (number) => `${folder}/build_${number}.rbf`));
  const index = await compare([
    { files: filesAt(files, 'top.txt'), folders: Object.fromEntries(['_Unstable', ...folders].map((path) => [path, {}])) },
    { files: filesAt('top.txt'), folders: { _Unstable: {} } },
  ]);
  assert.deepEqual(runsOf(index), ['3 folders and 36 files only in one']);
  assert.deepEqual(list(index).slice(0, 4), ['_Unstable', '[3 folders and 36 files only in one]', '_Core 000', 'build_000.rbf']);

  const archive = (id, count) => ({
    description: `Bundle ${id}`,
    extract: 'all',
    target_folder: 'games/',
    archive_file: { url: 'https://example.com/a.zip', size: 1, hash: 'h' },
    summary_inline: { files: Object.fromEntries(listed(count, (number) => [`games/${id}/${number}.bin`, { arc_id: id, size: 1, hash: 'h' }])), folders: { [`games/${id}`]: { arc_id: id } } },
  });
  const archives = await compare([{}, { archives: { a: archive('a', 1), b: archive('b', 1200) } }], { build: buildArchivesIndex });
  const [run] = archives.runs.byId.values();
  assert.deepEqual([runsOf(archives), run.group.mark, run.depth, run.parentId], [[`2 archives, 4 folders and ${(1201).toLocaleString()} files only in two`], '+', 0, null]);

  // Its archives start closed too, and so does one alone.
  const expanded = new Set([...archives.closedAtFirst].filter((rowId) => rowId !== run.id));
  assert.deepEqual(list(archives, expanded).slice(1), ['a', 'b']);
  const alone = await compare([{}, { archives: { a: archive('a', 3) } }], { build: buildArchivesIndex });
  assert.deepEqual(list(alone, alone.closedAtFirst), ['a']);

  // One of each is not in the plural.
  assert.equal(countRun({ ...run, counts: { archives: 1, folders: 1, files: 1 } }), '1 archive, 1 folder and 1 file');
});

test('with only the differences shown, a run goes on over what was between its rows', async () => {
  const cores = listed(24, (number) => `cores/core_${number}.rbf`);
  const databases = [{ files: filesAt(cores) }, { files: filesAt(cores[12]) }];
  assert.deepEqual(runsOf(await compare(databases)), ['12 files only in one', '11 files only in one']);
  assert.deepEqual(runsOf(await compare(databases, { show: 'differences' })), ['23 files only in one']);
});

test('with only what is modified, or the same, shown there are no runs, and nothing starts closed', async () => {
  // The same two of three databases have them all, twelve alike and twelve not.
  const [alike, versions] = ['alike', 'versions'].map((folder) => listed(12, (number) => `${folder}/file_${number}.rbf`));
  const newer = Object.fromEntries(versions.map((path) => [path, { hash: 'newer', size: 1 }]));
  const databases = [{ files: filesAt(alike, versions, 'top.txt') }, { files: { ...filesAt(alike, 'top.txt'), ...newer } }, { files: filesAt('top.txt') }];
  assert.deepEqual(runsOf(await compare(databases, { show: 'differences' })), ['2 folders and 24 files only in one and two']);

  const modified = await compare(databases, { show: 'modified' });
  assert.deepEqual(list(modified, modified.closedAtFirst), ['versions', ...listed(12, (number) => `file_${number}.rbf`)]);
  const files = await compare(databases, { show: 'modified-files' });
  assert.deepEqual(list(files, files.closedAtFirst), list(modified));
  const same = await compare(databases, { show: 'same' });
  assert.deepEqual(list(same, same.closedAtFirst), ['top.txt']);
  for (const index of [modified, files, same]) {
    assert.equal(index.runs, null);
    assert.equal(index.listedById, index.rowsById);
  }

  // Nor in the archives.
  const archive = (hash) => ({
    archives: {
      bundle: {
        description: 'Bundle',
        extract: 'all',
        target_folder: 'games/',
        archive_file: { url: 'https://example.com/a.zip', size: 1, hash: 'h' },
        summary_inline: { files: Object.fromEntries(listed(5, (number) => [`games/${number}.bin`, { arc_id: 'bundle', size: 1, hash }])), folders: {} },
      },
    },
  });
  const inArchives = (show) => compare([archive('older'), archive('newer'), {}], { show, build: buildArchivesIndex });
  assert.deepEqual(runsOf(await inArchives('differences')), ['5 files only in one and two']);
  const archives = await inArchives('modified');
  assert.deepEqual(list(archives, archives.closedAtFirst), ['bundle', 'games', ...listed(5, (number) => `${number}.bin`)]);
});

test('with more than two databases, a run is of what the same ones have, with nothing inside that only some of those do', async () => {
  const shared = listed(12, (number) => `shared/file_${number}.rbf`);
  const mixed = listed(12, (number) => `mixed_${number}/file.rbf`);
  const others = { files: filesAt('top.txt'), folders: { shared: {} } };
  const index = await compare([
    { files: filesAt(shared, mixed, listed(12, (number) => `mixed_005/own_${number}.rbf`)) },
    { files: filesAt(shared, mixed) },
    others,
  ]);
  // The folder with files of its own that only the first one has is not in a run with those around it:
  // the ones before it are ten rows, and it has a run of its own inside.
  assert.deepEqual(runsOf(index), ['5 folders and 5 files only in one and two', '12 files only in one', '6 folders and 6 files only in one and two', '12 files only in one and two']);
  assert.deepEqual([...index.runs.byId.values()].map(({ group }) => group.mark), ['AB', 'A', 'AB', 'AB']);
  // It starts open, to show whose each file is.
  assert.equal(index.closedAtFirst.has(rowNamed(index, 'mixed_005').id), false);

  // A file that they have, but not alike, is still only theirs.
  const changed = await compare([{ files: filesAt(mixed) }, { files: { ...filesAt(mixed), 'mixed_005/file.rbf': { hash: 'newer', size: 1 } } }, others]);
  assert.deepEqual(runsOf(changed), ['12 folders and 12 files only in one and two']);
});

test('a compressed run is only its bar, whatever is open inside; its rows show again as they were', async () => {
  const files = listed(3, (number) => listed(5, (file) => `new_${number}/file_${file}.rbf`)).flat();
  const index = await compare([{ files: filesAt('a.txt', 'z.txt') }, { files: filesAt('a.txt', files, 'z.txt') }]);
  const [run] = index.runs.byId.values();
  assert.deepEqual(list(index, new Set([run.id])), ['[3 folders and 15 files only in two]', 'a.txt', 'z.txt']);
  assert.deepEqual(list(index, new Set([rowNamed(index, 'new_001').id])).slice(0, 9), ['[3 folders and 15 files only in two]', 'new_000', ...listed(5, (file) => `file_${file}.rbf`), 'new_001', 'new_002']);

  // To show a row inside it, both its folder and the run open.
  const deep = index.rowsById.get([...index.rowsById.keys()].find((rowId) => rowId.endsWith('new_002/file_004.rbf')));
  assert.deepEqual(findRowsHiding(index, deep.id), [rowNamed(index, 'new_002').id, run.id]);
  assert.deepEqual(findRowsHiding(index, rowNamed(index, 'new_002').id), [run.id]);
  assert.deepEqual(findRowsHiding(index, rowNamed(index, 'a.txt').id), []);
});

test('rows that are not compared, or without a run, are listed as they are', async () => {
  const single = buildFilesystemIndex({ filesystemTree: (await inspect('one', { files: filesAt(listed(30, (number) => `file_${number}.rbf`)) })).filesystemTree });
  const alike = await compare([{ files: filesAt(listed(30, (number) => `file_${number}.rbf`)) }, { files: filesAt(listed(30, (number) => `file_${number}.rbf`)) }]);
  for (const index of [single, alike]) {
    assert.equal(index.runs, null);
    assert.equal(index.closedAtFirst.size, 0);
    // The very same rows, so nothing is looked up twice.
    assert.equal(index.listedById, index.rowsById);
    assert.deepEqual(collectVisibleRowIds(index.rootIds, index.rowsById, NONE, index.runs), index.rootIds);
    assert.equal(findRunInView({ index, layout: null, viewportTop: 500 }), null);
  }
});

test('the list starts with its runs compressed, and with the folders that only the same databases have closed: those in a run, at every level, and one alone that is as long as a run', async () => {
  // Shared folders between them, which stay open however long, so that each is alone but the last two.
  const both = listed(4, (number) => `both_${number}.rbf`);
  const shared = ['b', 'd', 'f', 'h'].flatMap((folder) => both.map((name) => `${folder}/${name}`));
  const index = await compare([
    {
      files: filesAt(
        listed(3, (number) => `a_three/${number}.rbf`),
        listed(2, (number) => `c_two/${number}.rbf`),
        listed(4, (number) => `e_four/in/${number}.rbf`),
        listed(2, (number) => `g_deep/er/${number}.rbf`),
        ['i_new/sub/1.rbf', 'i_new/2.rbf', 'j_new/3.rbf'],
        shared,
      ),
    },
    { files: filesAt(shared) },
  ]);
  const run = '[3 folders and 3 files only in one]';
  const upTo = [
    // Four rows with its files; one of three stays open.
    ...['a_three', 'b', ...both],
    ...['c_two', '000.rbf', '001.rbf', 'd', ...both],
    // A bar inside it stands for its files already.
    ...['e_four', 'in', '[4 files only in one]', 'f', ...both],
    // Four rows down to its deepest files.
    ...['g_deep', 'h', ...both],
  ];
  assert.deepEqual(list(index, index.closedAtFirst), [...upTo, run]);
  // No files: a closed one would hide its details.
  assert.deepEqual([...index.closedAtFirst].filter((rowId) => index.rowsById.get(rowId)?.childIds.length === 0), []);

  // Opened one at a time, each shows what is right inside it.
  const opening = (...names) => {
    const open = new Set(names.map((name) => (name === run ? [...index.runs.byId.values()].at(-1).id : rowNamed(index, name).id)));
    return list(index, new Set([...index.closedAtFirst].filter((rowId) => !open.has(rowId))));
  };
  assert.deepEqual(opening(run), [...upTo, run, 'i_new', 'j_new']);
  assert.deepEqual(opening(run, 'i_new'), [...upTo, run, 'i_new', 'sub', '2.rbf', 'j_new']);
  assert.deepEqual(opening('g_deep').slice(upTo.indexOf('g_deep')), ['g_deep', 'er', 'h', ...both, run]);
});

test('the bars take their place in the list as rows of their own: they touch the others, share their outline, and keep the page still when measured', async () => {
  const both = listed(30, (number) => `a/shared_${number}.rbf`);
  const index = await compare([{ files: filesAt(both, listed(30, (number) => `cores/core_${number}.rbf`)) }, { files: filesAt(both, 'cores/z.rbf') }]);
  const [run] = index.runs.byId.values();
  assert.equal(index.listedById.get(run.id), run);
  assert.equal(index.listedById.get(run.entryIds[0]).node.name, 'core_000.rbf');
  assert.ok(!index.rowsById.has(run.id));

  const rowIds = collectVisibleRowIds(index.rootIds, index.rowsById, NONE, index.runs);
  const at = rowIds.indexOf(run.id);
  assert.deepEqual(rowIds.slice(at - 1, at + 2).map((rowId) => nameOf(index, rowId)), ['cores', '[30 files only in one]', 'core_000.rbf']);
  // The bar is as wide as its entries, one step in from their folder: the folder draws the line between them.
  assert.deepEqual(rowOutline(rowIds, index.listedById, at), { topLine: false, bottomLine: false, corners: 'none none none none' });
  assert.equal(rowOutline(rowIds, index.listedById, at - 1).bottomLine, true);

  const source = { rowIds, rowsById: index.listedById, collapsedIds: NONE, detailOverrides: new Map(), defaultDetailed: false, measuredHeights: new Map() };
  const layout = buildVirtualRowLayout(source);
  assert.equal(layout.bottoms[at] - layout.offsets[at], estimateRowHeight(run, { collapsed: false, detailsVisible: false }));
  // An estimate is about 1.2 times what a row measures: 40px, or 62px on a phone, where it takes two lines.
  assert.deepEqual(['wide', 'narrow', 'phone'].map((screen) => estimateRowHeight(run, { collapsed: true, detailsVisible: true, screen })), [49, 49, 75]);

  // Measured at 40px, the rows after it move up by the difference, and a page scrolled past it moves with them.
  const measuredHeights = mergeMeasuredHeights(source.measuredHeights, [[getRowMeasurementKey(run.id, { collapsed: false, detailsVisible: false }), 40]]);
  const measured = updateVirtualRowLayout(layout, { ...source, measuredHeights });
  assert.equal(measured.offsets[at + 1], layout.offsets[at + 1] - 9);
  assert.equal(getMeasurementScrollDelta({ ...source, currentMeasuredHeights: source.measuredHeights, nextMeasuredHeights: measuredHeights, viewportTop: layout.offsets[at + 5], currentLayout: layout }), -9);

  // When the bar is the first row near the screen, the folder it is in is drawn above it all the same.
  const { items } = buildVirtualRows({ layout, rowsById: index.listedById, containerTop: 0, scrollY: layout.offsets[at] + TREE_OVERSCAN_PX + 5, viewportHeight: 60 });
  assert.deepEqual(items.slice(0, 4).map(({ rowId }) => nameOf(index, rowId)), ['a', 'cores', '[30 files only in one]', 'core_000.rbf']);
});

test('a run can be compressed from anywhere in it while its bar is above the screen', async () => {
  const folders = listed(4, (number) => listed(5, (file) => `new_${number}/file_${file}.rbf`)).flat();
  const index = await compare([{ files: filesAt('z.txt') }, { files: filesAt(folders, 'z.txt') }]);
  const [run] = index.runs.byId.values();
  const rowIds = collectVisibleRowIds(index.rootIds, index.rowsById, NONE, index.runs);
  const layout = buildVirtualRowLayout({ rowIds, rowsById: index.listedById, collapsedIds: NONE, detailOverrides: new Map(), defaultDetailed: false, measuredHeights: new Map() });
  const topAt = (rowId, past = 0) => findRunInView({ index, layout, viewportTop: layout.offsets[layout.rowIndexById.get(rowId)] + past });
  const last = rowIds.at(-2);

  // Not while the list starts below the top of the screen, or any of the bar is on it.
  assert.equal(findRunInView({ index, layout, viewportTop: -200 }), null);
  assert.equal(topAt(run.id), null);
  assert.equal(topAt(run.id, 20), null);
  // From its first entry to its last, a file inside a folder.
  assert.equal(topAt(run.entryIds[0]), run);
  assert.equal(index.rowsById.get(last).depth, 1);
  assert.equal(topAt(last, 50), run);
  // Nor after it.
  assert.equal(nameOf(index, rowIds.at(-1)), 'z.txt');
  assert.equal(topAt(rowIds.at(-1)), null);
  assert.equal(findRunInView({ index, layout, viewportTop: layout.totalHeight + 500 }), null);
});
