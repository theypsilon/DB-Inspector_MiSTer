import assert from 'node:assert/strict';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';

import { isDownloaderDatabase, readUploadCandidate } from '../../src/lib/database.js';
import {
  captureDrop,
  describeStagedUploads,
  hashContent,
  isUploadCandidateName,
  listDroppedFiles,
  offerStagedUploads,
  readFileBytes,
  readUploadSource,
  sourcesFromChosenFiles,
  sourcesFromDrop,
} from '../../src/lib/uploads.js';

const database = (dbId, extra = {}) => ({ db_id: dbId, timestamp: 1710000000, files: {}, folders: {}, ...extra });
const bytesOf = (value) => strToU8(typeof value === 'string' ? value : JSON.stringify(value));
const zipOf = (name, value) => zipSync({ [name]: bytesOf(value) });
const file = (name, content) => new File([content instanceof Uint8Array ? content : bytesOf(content)], name);

test('only databases that Downloader would accept count', () => {
  assert.equal(isDownloaderDatabase(database('a')), true);
  assert.equal(isDownloaderDatabase(database('a', { v: 1, archives: {}, tag_dictionary: {}, linux: null })), true);
  for (const broken of [
    null,
    [],
    { ...database('a'), db_id: '' },
    { ...database('a'), db_id: 7 },
    { db_id: 'a', files: {}, folders: {} },
    { db_id: 'a', timestamp: 1, folders: {} },
    { db_id: 'a', timestamp: 1, files: {} },
    database('a', { timestamp: '1710000000' }),
    database('a', { files: [] }),
    database('a', { v: -1 }),
    database('a', { v: null }),
    database('a', { zips: null }),
    database('a', { archives: [] }),
    database('a', { tag_dictionary: 'x' }),
    database('a', { linux: 'x' }),
    database('a', { base_files_url: null }),
  ]) {
    assert.equal(isDownloaderDatabase(broken), false, JSON.stringify(broken));
  }
});

test('upload candidates are databases or database lists, and anything unreadable is null', () => {
  assert.deepEqual(readUploadCandidate(bytesOf(database('a')), 'a.json'), { kind: 'database', dbId: 'a' });
  assert.deepEqual(readUploadCandidate(zipOf('db.json', database('b')), 'b.json.zip'), { kind: 'database', dbId: 'b' });
  assert.equal(readUploadCandidate(bytesOf({ theme: 'dark' }), 'settings.json'), null);
  assert.equal(readUploadCandidate(bytesOf('{'), 'broken.json'), null);
  assert.equal(readUploadCandidate(bytesOf('[MiSTer]\nvideo_mode=0\n[menu]\nkey=1\n'), 'MiSTer.ini'), null);

  const list = readUploadCandidate(bytesOf('[mister]\nfilter=arcade\n\n[a]\ndb_url=https://example.com/a.json\n'), 'x.ini');
  assert.equal(list.kind, 'ini');
  assert.equal(list.defaultFilter, 'arcade');
  assert.deepEqual(list.entries.map(({ dbId }) => dbId), ['a']);
});

test('only .ini, .json and .json.zip files are read', () => {
  assert.deepEqual(
    ['a.json', 'B.JSON.ZIP', 'downloader.ini', 'a.zip', 'a.ini.zip', 'a.txt', 'json'].map(isUploadCandidateName),
    [true, true, true, false, false, false, false],
  );
});

test('identical content always gets the same digest, with or without SubtleCrypto', async () => {
  const one = bytesOf(database('a'));
  const same = bytesOf(database('a'));
  const other = bytesOf(database('b'));
  for (const subtle of [globalThis.crypto.subtle, undefined]) {
    assert.equal(await hashContent(one, subtle), await hashContent(same, subtle));
    assert.notEqual(await hashContent(one, subtle), await hashContent(other, subtle));
  }
  assert.match(await hashContent(one), /^[0-9a-f]{64}$/);
});

// A folder or file as browsers list them when dropped (FileSystemEntry).
function fileEntry(fullPath, content = '{}') {
  const name = fullPath.split('/').at(-1);
  return { isFile: true, isDirectory: false, name, fullPath, file: (resolve) => resolve(file(name, content)) };
}

function directoryEntry(fullPath, children, { batchSize = 2, unreadable = false } = {}) {
  return {
    isFile: false,
    isDirectory: true,
    name: fullPath.split('/').at(-1),
    fullPath,
    createReader() {
      let offset = 0;
      return {
        readEntries(resolve, reject) {
          if (unreadable) {
            reject(new Error('not allowed'));
            return;
          }
          resolve(children.slice(offset, offset + batchSize));
          offset += batchSize;
        },
      };
    },
  };
}

test('dropped folders are walked through every batch of every subfolder', async () => {
  const drop = {
    entries: [
      directoryEntry('/dbs', [
        fileEntry('/dbs/a.json'),
        fileEntry('/dbs/readme.md'),
        directoryEntry('/dbs/deep', [fileEntry('/dbs/deep/b.json.zip'), fileEntry('/dbs/deep/c.ini')]),
        directoryEntry('/dbs/locked', [fileEntry('/dbs/locked/d.json')], { unreadable: true }),
        fileEntry('/dbs/e.json'),
      ]),
      fileEntry('/loose.json'),
    ],
    files: [],
  };

  const found = await listDroppedFiles(drop);

  assert.deepEqual(found.map(({ path }) => path), ['dbs/a.json', 'dbs/deep/b.json.zip', 'dbs/deep/c.ini', 'dbs/e.json', 'loose.json']);
  assert.ok(found.every(({ file: found }) => found instanceof File));
});

test('a drop is read as entries when the browser can list folders, else as files, and adds an item for each', () => {
  const plainFile = file('a.json', '{}');
  const item = (entry) => ({ kind: 'file', webkitGetAsEntry: () => entry });
  const kinds = (drop) => sourcesFromDrop(drop).map(({ kind, name }) => `${kind} ${name}`);

  const withEntries = captureDrop({ items: [item(fileEntry('/a.json')), item(directoryEntry('/dbs', []))], files: [plainFile] });
  assert.equal(withEntries.entries.length, 2);
  assert.deepEqual(kinds(withEntries), ['file a.json', 'folder dbs']);

  const withoutEntries = captureDrop({ items: [item(null), item(null)], files: [plainFile, file('b.json', '{}')] });
  assert.equal(withoutEntries.entries, null);
  assert.deepEqual(kinds(withoutEntries), ['file a.json', 'file b.json']);
  assert.deepEqual(captureDrop({ items: [{ kind: 'string' }], files: [] }), { entries: null, files: [] });
});

test('chosen files add an item each, by name', () => {
  const chosen = [file('a.json', '{}'), file('b.json', '{}')];
  assert.deepEqual(sourcesFromChosenFiles(chosen), [
    { kind: 'file', name: 'a.json', file: chosen[0] },
    { kind: 'file', name: 'b.json', file: chosen[1] },
  ]);
});

test('a file is read a slice at a time, telling how much is read', async () => {
  const content = new Uint8Array(2.5 * 1024 * 1024).map((_, index) => index % 251);
  const read = [];
  const bytes = await readFileBytes(new File([content], 'big.json'), (count) => read.push(count));
  assert.deepEqual(read, [1048576, 2097152, 2621440]);
  assert.deepEqual(bytes, content);
  assert.deepEqual(await readFileBytes(new File([], 'empty.json')), new Uint8Array());
});

test('a dropped folder offers its databases in path order, identical files read once and other files skipped', async () => {
  const listText = '[mister]\nfilter=arcade\n\n[gamma]\ndb_url=https://example.com/gamma.json\nfilter=[mister] snes\n';
  const contents = {
    'root/z/list.ini': listText,
    'root/b.json.zip': zipOf('db.json', database('beta')),
    'root/a10.json': database('alpha', { timestamp: 2 }),
    'root/a2.json': database('alpha'),
    'root/copy/a2.json': database('alpha'),
    'root/zipped-list.json.zip': zipOf('list.ini', listText),
    'root/notes.txt': 'hello',
    'root/settings.json': { theme: 'dark' },
    'root/db.zip': zipOf('db.json', database('zipped')),
  };
  const root = directoryEntry(
    '/root',
    [
      ...Object.entries(contents)
        .filter(([path]) => path.split('/').length === 2)
        .map(([path, content]) => fileEntry(`/${path}`, content instanceof Uint8Array || typeof content === 'string' ? content : JSON.stringify(content))),
      directoryEntry('/root/z', [fileEntry('/root/z/list.ini', listText)]),
      directoryEntry('/root/copy', [fileEntry('/root/copy/a2.json', JSON.stringify(database('alpha')))]),
    ],
    { batchSize: 3 },
  );
  const progress = [];

  const result = await readUploadSource({ kind: 'folder', name: 'root', entry: root }, (step) => progress.push(step));
  const offer = offerStagedUploads([{ id: 1, result }]);

  assert.deepEqual(
    offer.entries.map(({ dbId, origin, title }) => [dbId, origin, title ?? null]),
    [
      ['alpha', 'root/a2.json', 'Database file'],
      ['alpha', 'root/a10.json', 'Database file'],
      ['beta', 'root/b.json.zip', 'Database file'],
      ['gamma', 'root/z/list.ini', null],
    ],
  );
  assert.equal(new Set(offer.entries.map(({ key }) => key)).size, 4);
  assert.equal(offer.entries[0].file.name, 'a2.json');
  assert.equal(offer.entries[3].dbUrl, 'https://example.com/gamma.json');
  assert.equal(offer.entries[3].sectionFilter, '[mister] snes');
  assert.equal(offer.fileCount, 4);
  assert.deepEqual(offer.misterOptions.map(({ label, filter }) => [label, filter]), [['root/z/list.ini', 'arcade']]);
  assert.deepEqual(offer.lists.map(({ source }) => source.sourceLabel), ['root/z/list.ini']);
  // The files named for databases or lists are read: not notes.txt, nor db.zip.
  assert.equal(result.files, 7);
  // copy/a2.json is a2.json again.
  assert.deepEqual(offer.byItem.get(1), { databases: 4, files: 4, duplicates: 1 });
  // The bytes read, file after file, out of all of them.
  const reads = progress.filter((step) => step.read !== undefined);
  assert.equal(reads[0].read, 0);
  assert.ok(reads.every((step, index) => step.total === result.size && step.files === 7 && (index === 0 || step.read >= reads[index - 1].read)));
  assert.equal(reads.at(-1).read, result.size);
});

test('a file chosen or dropped itself is read whatever its name; a folder\'s files only with a database\'s or a list\'s', async () => {
  const read = async (source) => offerStagedUploads([{ id: 1, result: await readUploadSource(source) }]).entries.map(({ dbId }) => dbId);
  const zipped = zipOf('db.json', database('zipped'));
  assert.deepEqual(await read({ kind: 'file', name: 'db.zip', file: file('db.zip', zipped) }), ['zipped']);
  // A database list zipped under a plain .zip name, as downloader_bazset.zip is.
  const zippedList = zipOf('downloader.ini', '[bazset]\ndb_url = https://example.com/bazset/db.json.zip\n');
  assert.deepEqual(await read({ kind: 'file', name: 'downloader_bazset.zip', file: file('downloader_bazset.zip', zippedList) }), ['bazset']);
  assert.deepEqual(await read({ kind: 'file', name: 'database', entry: fileEntry('/database', JSON.stringify(database('bare'))) }), ['bare']);
  assert.deepEqual(await read({ kind: 'folder', name: 'dbs', entry: directoryEntry('/dbs', [fileEntry('/dbs/db.zip', zipped)]) }), []);
  // A list named as a database is not one inside a folder.
  const listAsJson = fileEntry('/dbs/list.json.zip', zipOf('downloader.ini', '[a]\ndb_url=https://example.com/a.json\n'));
  assert.deepEqual(await read({ kind: 'folder', name: 'dbs', entry: directoryEntry('/dbs', [listAsJson]) }), []);
});

test('items offer their databases together, in the order they were added, content already offered once', async () => {
  const read = async (id, source) => ({ id, result: await readUploadSource(source) });
  const items = [
    await read(1, { kind: 'file', name: 'a.json', file: file('a.json', database('alpha')) }),
    { id: 2, result: null },
    await read(3, { kind: 'folder', name: 'more', entry: directoryEntry('/more', [fileEntry('/more/b.json', JSON.stringify(database('beta'))), fileEntry('/more/copy.json', JSON.stringify(database('alpha')))]) }),
    await read(4, { kind: 'file', name: 'again.json', file: file('again.json', database('alpha')) }),
    await read(5, { kind: 'file', name: 'list.ini', file: file('list.ini', '[mister]\nfilter=arcade\n\n[c]\ndb_url=https://example.com/c.json\n') }),
  ];

  const offer = offerStagedUploads(items);
  assert.deepEqual(offer.entries.map(({ dbId, origin }) => `${dbId} ${origin}`), ['alpha a.json', 'beta more/b.json', 'c list.ini']);
  assert.equal(offer.fileCount, 3);
  assert.deepEqual(offer.misterOptions.map(({ label }) => label), ['list.ini']);
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((id) => offer.byItem.get(id) ?? null),
    [
      { databases: 1, files: 1, duplicates: 0 },
      null,
      { databases: 1, files: 1, duplicates: 1 },
      { databases: 0, files: 0, duplicates: 1 },
      { databases: 1, files: 1, duplicates: 0 },
    ],
  );
  // Without the first, the copy in the folder offers alpha.
  assert.deepEqual(offerStagedUploads(items.slice(1)).entries.map(({ origin }) => origin), ['more/b.json', 'more/copy.json', 'list.ini']);
});

test('the Upload card says how far each item is read and what it holds, and what Open will do', async () => {
  const done = async (id, source) => {
    const result = await readUploadSource(source);
    return { id, kind: source.kind, name: source.name, phase: 'done', visited: 0, read: result.size, total: result.size, files: result.files, result };
  };
  const pending = (id, kind, name, changes) => ({ id, kind, name, phase: 'waiting', visited: 0, read: 0, total: 0, files: 0, result: null, ...changes });
  const describe = (items) => {
    const { rows, action, summary } = describeStagedUploads(items);
    return { rows: rows.map(({ size, progress, tone, status }) => [size, progress, tone, status]), action: [action.kind, action.label, action.disabled], summary };
  };
  const alpha = await done(1, { kind: 'file', name: 'a.json', file: file('a.json', database('alpha')) });
  const list = await done(2, { kind: 'file', name: 'list.ini', file: file('list.ini', '[a]\ndb_url=https://example.com/a.json\n\n[b]\ndb_url=https://example.com/b.json\n') });
  const settings = await done(3, { kind: 'file', name: 'settings.json', file: file('settings.json', { theme: 'dark' }) });
  const folder = await done(4, {
    kind: 'folder',
    name: 'more',
    entry: directoryEntry('/more', [fileEntry('/more/b.json', JSON.stringify(database('beta'))), fileEntry('/more/a.json', JSON.stringify(database('alpha')))]),
  });
  const notes = await done(5, { kind: 'folder', name: 'notes', entry: directoryEntry('/notes', [fileEntry('/notes/readme.md', '# notes')]) });
  const odd = await done(6, { kind: 'folder', name: 'odd', entry: directoryEntry('/odd', [fileEntry('/odd/settings.json', '{}')]) });
  const size = (item) => `${item.result.size} B`;

  // While items are read, nothing opens yet.
  assert.deepEqual(
    describe([
      pending(7, 'file', 'big.json.zip'),
      pending(8, 'folder', 'dbs', { phase: 'listing' }),
      pending(9, 'folder', 'dbs', { phase: 'listing', visited: 150 }),
      pending(10, 'file', 'big.json.zip', { phase: 'reading', read: 1536, total: 4096 }),
      pending(11, 'folder', 'dbs', { phase: 'reading', read: 5, total: 10, files: 12 }),
      pending(12, 'file', 'gone.json', { phase: 'failed' }),
      pending(13, 'file', 'big.json.zip', { phase: 'reading', read: 4096, total: 4096 }),
    ]),
    {
      rows: [
        ['', 0, 'busy', 'Waiting'],
        ['', null, 'busy', 'Looking inside…'],
        ['150 files', null, 'busy', 'Looking inside…'],
        ['4.0 KB', 0.37, 'busy', 'Reading… 37%'],
        ['12 files', 0.5, 'busy', 'Reading… 50%'],
        ['', 1, 'error', 'Could not be read'],
        // Read, it is checked for databases.
        ['4.0 KB', 1, 'busy', 'Checking…'],
      ],
      action: ['busy', 'Reading files…', true],
      summary: 'Reading 6 items…',
    },
  );

  // Once read: what each holds, what was already there, and what Open opens; each status short
  // enough to share its row's line, the whole sentence in its detail.
  const read = [alpha, list, settings, folder, notes, odd];
  assert.deepEqual(describe(read), {
    rows: [
      [size(alpha), 1, 'ok', '1 database'],
      [size(list), 1, 'ok', '2 databases'],
      [size(settings), 1, 'warn', 'Not a database'],
      ['2 files', 1, 'ok', '1 database'],
      ['0 files', 1, 'warn', 'No database files'],
      ['1 file', 1, 'warn', 'No databases'],
    ],
    action: ['choose', 'Open 4 databases…', false],
    summary: '4 databases in 6 items, ready to open.',
  });
  assert.deepEqual(describeStagedUploads(read).rows.map(({ detail }) => detail), [
    '1 database',
    'A database list with 2 databases',
    'Not a database Downloader would accept',
    '1 database in 1 file, 1 file already added',
    'No .json, .json.zip or .ini files in it',
    'No database Downloader would accept in its 1 file',
  ]);
  assert.deepEqual(describe([alpha, { ...alpha, id: 9 }]).rows[1], [size(alpha), 1, 'muted', 'Already added']);
  assert.deepEqual(describe([settings, alpha]).action, ['one', 'Open database', false]);
  assert.deepEqual(describe([settings, notes]).action, ['none', 'No databases to open', true]);

  // A file alone opens as a file always has: its database, its list's databases, or, when
  // Downloader would not accept it, anyway, to show its issues.
  assert.deepEqual(describe([alpha]).action, ['file', 'Open database', false]);
  assert.deepEqual(describe([list]).action, ['file', 'Open 2 databases…', false]);
  assert.deepEqual(describe([settings]).action, ['file', 'Open anyway', false]);
  assert.deepEqual(describe([folder]).action, ['choose', 'Open 2 databases…', false]);
  assert.deepEqual(describe([pending(12, 'file', 'gone.json', { phase: 'failed' })]).action, ['none', 'No databases to open', true]);
});

test('the Upload card offers to compare its databases once they are read, when there are two to four of them', async () => {
  const done = async (id, name, content) => {
    const result = await readUploadSource({ kind: 'file', name, file: file(name, content) });
    return { id, kind: 'file', name, phase: 'done', visited: 0, read: result.size, total: result.size, files: result.files, result };
  };
  const [alpha, beta, gamma, again, delta, epsilon] = await Promise.all([
    done(1, 'a.json', database('alpha')),
    done(2, 'b.json', database('beta')),
    done(3, 'c.json', database('gamma')),
    done(4, 'a (1).json', database('alpha')),
    done(6, 'd.json', database('delta')),
    done(7, 'e.json', database('epsilon')),
  ]);
  const compareLabel = (items) => describeStagedUploads(items).compare?.label ?? null;

  assert.equal(compareLabel([alpha, beta]), 'Compare the two databases');
  assert.equal(compareLabel([alpha, beta, gamma]), 'Compare the three databases');
  assert.equal(compareLabel([alpha, beta, gamma, delta]), 'Compare the four databases');
  // The same content twice is one database.
  assert.deepEqual([[alpha], [alpha, again], [alpha, beta, gamma, delta, epsilon]].map((items) => compareLabel(items)), [null, null, null]);
  assert.equal(compareLabel([alpha, beta, { ...gamma, phase: 'reading', result: null }]), null);
  // Two versions of one database, too, although only one of them could be opened with others.
  assert.equal(compareLabel([alpha, await done(5, 'a.json', database('alpha', { timestamp: 1720000000 }))]), 'Compare the two databases');
});

