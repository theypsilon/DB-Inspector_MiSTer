import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { droppedEntries, file, openApp, zipJson } from '../support/app.js';

// Mirrors tests/uploads.spec.js.

const GAMMA_URL = 'https://example.com/uploads/gamma.json';

const ALPHA = database('alpha', { 'alpha.rbf': { size: 1, tags: [0] } });
const ALPHA_FORK = database('alpha', { 'fork.rbf': { size: 2 } });
const BETA = database('beta', { 'beta.rbf': { size: 3 } });
const GAMMA = database('gamma', { 'gamma.rbf': { size: 4 } });
const BETA_ZIP = zipJson(BETA);
const LIST_INI = `[mister]\nfilter=arcade\n\n[gamma]\ndb_url=${GAMMA_URL}\n`;

const ROUTES = { [GAMMA_URL]: { body: GAMMA } };

let app;
afterEach(() => app?.close());

test('several chosen files offer their databases, and other files are skipped without a word', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.upload(
    file('a.json', ALPHA),
    file('copy-of-a.json', ALPHA),
    file('b.json.zip', BETA_ZIP),
    file('notes.txt', 'hello'),
    file('broken.json', '{'),
    file('settings.json', { theme: 'dark' }),
    file('list.ini', LIST_INI),
  );

  assert.equal(app.view.choice.title, 'Choose databases from your files');
  const picker = app.openChoice();
  assert.deepEqual(picker.selected, ['alpha (a.json)', 'beta (b.json.zip)', 'gamma (list.ini)']);
  assert.equal(picker.entries.length, 3);
  assert.equal(picker.entries[0].origin, 'a.json');
  assert.equal(picker.misterOptions[0].label, 'list.ini');
  // "Apply the [mister] filter" starts checked.
  assert.equal(picker.misterKey, picker.misterOptions[0].key);
  assert.equal(app.view.choice.description, 'Found 3 databases in 3 files.');
  assert.equal(app.errorMessage, '');

  assert.equal(picker.openLabel, 'Open 3 selected databases');
  await picker.open();
  assert.equal(app.view.heading, '3 combined databases');
  assert.deepEqual(app.view.appliedFilters, [
    'alphaarcadeshared filter',
    'betaarcadeshared filter',
    'gammaarcadeshared filter',
  ]);
  // Uploaded databases cannot be shared, so only the list's remote database is in the link. Shown
  // alone with the shared filter as FILTER, it gets the filter it has here.
  assert.equal(app.hash, `#db=${GAMMA_URL}&filter=arcade`);

  // Files with the same content as loaded databases are marked as loaded.
  await app.upload(file('again.json', ALPHA), file('again.json.zip', BETA_ZIP), file('fork.json', ALPHA_FORK));
  const again = app.openChoice();
  assert.equal(again.entries.length, 3);
  assert.deepEqual(again.loaded, ['alpha (again.json)', 'beta (again.json.zip)']);
});

test('a dropped folder offers the databases of all its folders, one selected per db_id', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.drop(
    droppedEntries({
      'my-dbs/one/alpha.json': ALPHA,
      'my-dbs/one/deep/beta.json.zip': zipJson(BETA),
      'my-dbs/two/alpha-copy.json': ALPHA,
      'my-dbs/two/alpha-fork.json': ALPHA_FORK,
      'my-dbs/two/list.ini': LIST_INI,
      'my-dbs/readme.md': '# My databases',
    }),
  );

  const picker = app.openChoice();
  assert.equal(picker.entries.length, 4);
  assert.deepEqual(picker.selected, [
    'alpha (my-dbs/one/alpha.json)',
    'beta (my-dbs/one/deep/beta.json.zip)',
    'gamma (my-dbs/two/list.ini)',
  ]);

  // Only one database per db_id can be selected.
  picker.click('alpha (my-dbs/two/alpha-fork.json)');
  assert.equal(picker.conflict.selected.dbId, 'alpha');
  picker.replaceConflict();
  assert.deepEqual(picker.selected, [
    'beta (my-dbs/one/deep/beta.json.zip)',
    'alpha (my-dbs/two/alpha-fork.json)',
    'gamma (my-dbs/two/list.ini)',
  ]);

  assert.equal(picker.openLabel, 'Open 3 selected databases');
  await picker.open();
  assert.equal(app.view.heading, '3 combined databases');
  assert.deepEqual(app.view.cards, ['beta', 'alpha', 'gamma']);
  assert.ok(app.view.files.includes('fork.rbf'));
});

test('several lists offer their [mister] filters to choose one from, and a folder holding one database opens it', async () => {
  const alphaListUrl = GAMMA_URL.replace('gamma.json', 'alpha.json');
  app = await openApp('/', { routes: { ...ROUTES, [alphaListUrl]: { body: database('alpha_list', {}) } } });

  await app.drop(
    droppedEntries({
      'lists/a/downloader.ini': LIST_INI,
      'lists/b/other.ini': `[mister]\nfilter=console\n\n[alpha_list]\ndb_url=${alphaListUrl}\n`,
    }),
  );
  const picker = app.openChoice();
  // Two [mister] filters, plus "No [mister] filter": the first one is chosen.
  assert.equal(picker.misterOptions.length, 2);
  assert.equal(picker.misterKey, picker.misterOptions[0].key);
  assert.equal(picker.misterOptions[0].label, 'lists/a/downloader.ini');

  picker.setMister(picker.misterOptions[1].key);
  assert.equal(picker.openLabel, 'Open 2 selected databases');
  await picker.open();
  assert.deepEqual(app.view.appliedFilters, ['gammaconsoleshared filter', 'alpha_listconsoleshared filter']);

  // A folder holding one database opens it, as the only database found always does: here, asking
  // first whether to combine it with the loaded ones.
  await app.addDrop(droppedEntries({ 'single/alpha.json': ALPHA }));
  assert.deepEqual(app.uploads, { rows: ['single · 1 file · 1 database in 1 file'], open: 'Open database' });
  await app.openUploads();
  assert.equal(app.state.choicePickerOpen, false);
  await app.loadAlone();
  assert.equal(app.view.heading, 'alpha');
  assert.deepEqual(app.uploads.rows, []);
});

test('databases opened together share the chosen [mister] filter, else the current FILTER', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.upload(file('beta.json', BETA));
  await app.typeFilter('console', { pause: false });
  assert.equal(app.filter, 'console');
  const files = () => [file('a.json', ALPHA), file('list.ini', LIST_INI)];

  // The list's [mister] filter wins over FILTER (console).
  await app.upload(...files());
  let picker = app.openChoice();
  assert.equal(picker.openLabel, 'Open 2 selected databases');
  await picker.open();
  await app.loadAlone();
  assert.deepEqual(app.view.appliedFilters, ['alphaarcadeshared filter', 'gammaarcadeshared filter']);

  // Without it, the current FILTER is shared. Both databases are loaded already, so they open
  // again without a question.
  await app.typeSharedFilter('console', { pause: false });
  await app.upload(...files());
  picker = app.openChoice();
  assert.equal(picker.loaded.length, 2);
  // Unchecking "Apply the [mister] filter".
  picker.setMister(null);
  await picker.open();
  assert.deepEqual(app.view.appliedFilters, ['alphaconsoleshared filter', 'gammaconsoleshared filter']);
  assert.equal(app.prompt, null);
  assert.equal(app.state.choicePickerOpen, false);
  assert.equal(app.state.catalogModalOpen, false);
});

test('dropped folders and files are walked the same way, and a single dropped file opens directly', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.drop(
    droppedEntries({
      'dropped/sub/beta.json.zip': zipJson(BETA),
      'dropped/sub/ignored.txt': 'nothing',
      'loose.json': ALPHA,
    }),
  );
  const picker = app.openChoice();
  assert.deepEqual(picker.selected, ['beta (dropped/sub/beta.json.zip)', 'alpha (loose.json)']);
  await picker.close();

  app.close();
  app = await openApp('/', { routes: ROUTES });
  await app.drop(droppedEntries({ 'loose.json': ALPHA }));
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.state.choicePickerOpen, false);
});

test('files without databases say so, and leave nothing to open, but a file alone opens anyway', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.addFiles(file('notes.txt', 'hello'), file('settings.json', { theme: 'dark' }));
  assert.deepEqual(app.uploads, {
    rows: ['notes.txt · 5 B · Not a database Downloader would accept', 'settings.json · 16 B · Not a database Downloader would accept'],
    open: 'No databases to open (disabled)',
  });
  await app.openUploads();
  assert.equal(app.prompt, null);
  assert.equal(app.state.choicePickerOpen, false);
  assert.equal(app.view.heading, null);

  // A file Downloader would not accept still opens alone, as one file always has, with its issues.
  await app.clearUploads();
  await app.addFiles(file('no-timestamp.json', { db_id: 'loose_db', files: {}, folders: {} }));
  assert.equal(app.uploads.open, 'Open anyway');
  await app.openUploads();
  assert.equal(app.view.heading, 'loose_db');
  assert.ok(app.view.issues.length > 0);
  // And one that is not a database at all says why.
  await app.addFiles(file('broken.json', '{'));
  await app.openUploads();
  assert.match(app.errorMessage, /^Could not parse JSON inside broken\.json/);
});

test('drops and chosen files add up in the Upload card, each read in turn, until Open offers all their databases', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.addDrop(droppedEntries({ 'more/x/beta.json.zip': BETA_ZIP, 'more/y/alpha-fork.json': ALPHA_FORK, 'more/readme.md': '# More' }));
  await app.addFiles(file('a.json', ALPHA), file('list.ini', LIST_INI));
  // The same file again, under another name, adds nothing.
  await app.addDrop(droppedEntries({ 'copy-of-a.json': ALPHA }));
  assert.equal(app.view.heading, null);
  assert.deepEqual(app.uploads, {
    rows: [
      `more · 2 files · 2 databases in 2 files`,
      `a.json · ${JSON.stringify(ALPHA).length} B · 1 database`,
      `list.ini · ${LIST_INI.length} B · Database list with 1 database`,
      `copy-of-a.json · ${JSON.stringify(ALPHA).length} B · Already added`,
    ],
    open: 'Open 4 databases…',
  });

  await app.openUploads();
  const picker = app.openChoice();
  assert.equal(app.view.choice.title, 'Choose databases from your files');
  assert.equal(app.view.choice.description, 'Found 4 databases in 4 files.');
  assert.deepEqual(picker.names, [
    'beta (more/x/beta.json.zip)',
    'alpha (more/y/alpha-fork.json)',
    'alpha (a.json)',
    'gamma (list.ini)',
  ]);
  // One per db_id, the first of each.
  assert.deepEqual(picker.selected, ['beta (more/x/beta.json.zip)', 'alpha (more/y/alpha-fork.json)', 'gamma (list.ini)']);
  await picker.open();
  assert.equal(app.view.heading, '3 combined databases');
  // Opened, they leave the Upload card.
  assert.deepEqual(app.uploads.rows, []);
});

test('closing the picker goes back to the uploads, which stay until a selection from them opens', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(GAMMA_URL);
  await app.addFiles(file('a.json', ALPHA), file('b.json', BETA));
  assert.equal(app.view.heading, 'gamma');

  await app.openUploads();
  assert.equal(app.state.choicePickerOpen, true);
  await app.openChoice().close();
  // No panel stands in for the picker: the uploads are still in the Upload card.
  assert.equal(app.view.choice, null);
  assert.equal(app.uploads.rows.length, 2);

  // Cancelling the question about combining leaves them there too.
  await app.openUploads();
  await app.openChoice().open();
  await app.cancelLoad();
  assert.equal(app.view.heading, 'gamma');
  assert.equal(app.uploads.rows.length, 2);

  await app.openUploads();
  await app.openChoice().open();
  await app.combine();
  assert.equal(app.view.heading, '3 combined databases');
  assert.deepEqual(app.uploads.rows, []);
});

test('uploads can be removed one by one or cleared, and the only database left opens at once', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.addFiles(file('a.json', ALPHA), file('b.json', BETA), file('notes.txt', 'hello'));
  assert.equal(app.uploads.open, 'Open 2 databases…');

  await app.removeUpload('b.json');
  assert.deepEqual(app.uploads.rows.map((row) => row.split(' · ')[0]), ['a.json', 'notes.txt']);
  assert.equal(app.uploads.open, 'Open database');
  await app.openUploads();
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.state.choicePickerOpen, false);
  assert.deepEqual(app.uploads.rows, []);

  await app.addFiles(file('b.json', BETA));
  await app.clearUploads();
  assert.deepEqual(app.uploads, { rows: [], open: 'No databases to open (disabled)' });
  assert.equal(app.view.heading, 'alpha');
});

test('files uploaded while databases are loaded are chosen first, then combined or opened alone', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(GAMMA_URL);
  assert.equal(app.view.heading, 'gamma');

  const localGamma = database('gamma', { 'local-gamma.rbf': { size: 5 } });
  await app.upload(file('a.json', ALPHA), file('gamma.json', localGamma));
  assert.equal(app.state.choicePickerOpen, true);
  assert.equal(app.prompt, null);
  assert.equal(app.view.heading, 'gamma');

  const picker = app.openChoice();
  assert.equal(picker.openLabel, 'Open 2 selected databases');
  await picker.open();
  await app.combine();
  assert.deepEqual(app.prompt.conflicts.map(({ dbId }) => dbId), ['gamma']);
  await app.replaceIt();
  assert.deepEqual(app.view.cards, ['gamma', 'alpha']);
  assert.ok(app.view.files.includes('local-gamma.rbf'));
  assert.ok(!app.view.files.includes('gamma.rbf'));
});

function database(dbId, files, extra = {}) {
  return {
    db_id: dbId,
    v: 1,
    timestamp: 1710000000,
    base_files_url: 'https://example.com/files/',
    tag_dictionary: { arcade: 0 },
    files,
    folders: {},
    ...extra,
  };
}
