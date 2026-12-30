import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { selectInspectionKeyBase } from '../../../src/model/selectors.js';
import { countLoadedFiles, selectInspectionKey } from '../../../src/model/views.js';
import { droppedEntries, file, holdBack, openApp } from '../support/app.js';

const OLD_URL = 'https://example.com/compare/old.json';
const NEW_URL = 'https://example.com/compare/new.json';
const OTHER_URL = 'https://example.com/compare/other.json';
const LIST_URL = 'https://example.com/compare/downloader.ini';
const MISSING_URL = 'https://example.com/compare/missing.json';

function database(dbId, files, options = {}) {
  return { db_id: dbId, v: 1, timestamp: 1710000000, base_files_url: 'https://example.com/files/', files, folders: {}, ...options };
}

const OLD_FILES = {
  'cores/gone.rbf': { hash: 'g', size: 1, tags: ['arcade'] },
  'cores/kept.rbf': { hash: 'k', size: 1, tags: ['arcade'] },
  'games/changed.rom': { hash: 'one', size: 1, tags: ['console'] },
};
const NEW_FILES = {
  'cores/kept.rbf': { hash: 'k', size: 1, tags: ['arcade'] },
  'games/changed.rom': { hash: 'two', size: 2, tags: ['console'] },
  'games/hacks/new.rom': { hash: 'n', size: 1, tags: ['console'] },
};
// Two versions of one database, and another one that hides its console files by default.
const OLD = database('alpha', OLD_FILES);
const NEW = database('alpha', NEW_FILES, { timestamp: 1720000000 });
const OTHER = database('other', NEW_FILES, { default_options: { filter: '!console' } });
// More databases, with nothing to tell them apart but their db_id.
const [ONE_URL, TWO_URL, THREE_URL] = ['one', 'two', 'three'].map((dbId) => `https://example.com/compare/${dbId}.json`);
const [ONE, TWO, THREE] = ['one', 'two', 'three'].map((dbId) => database(dbId, { 'cores/kept.rbf': OLD_FILES['cores/kept.rbf'] }));

// A list with [mister]'s filter, the version of alpha with a filter of its own, and the other one; with
// two more databases, as many as can be compared; and with a fifth.
const LIST = `[mister]\nfilter=arcade\n\n[alpha]\ndb_url=${OLD_URL}\nfilter=!beta\n\n[other]\ndb_url=${OTHER_URL}\n`;
const FOUR_LIST = `${LIST}\n[one]\ndb_url=${ONE_URL}\n\n[two]\ndb_url=${TWO_URL}\n`;
const LONG_LIST = `${FOUR_LIST}\n[three]\ndb_url=${THREE_URL}\n`;
const FOUR_LIST_URL = 'https://example.com/compare/four.ini';
const LONG_LIST_URL = 'https://example.com/compare/long.ini';

const ROUTES = {
  [OLD_URL]: { body: OLD },
  [NEW_URL]: { body: NEW },
  [OTHER_URL]: { body: OTHER },
  [ONE_URL]: { body: ONE },
  [TWO_URL]: { body: TWO },
  [THREE_URL]: { body: THREE },
  [LIST_URL]: { contentType: 'text/plain', body: LIST },
  [FOUR_LIST_URL]: { contentType: 'text/plain', body: FOUR_LIST },
  [LONG_LIST_URL]: { contentType: 'text/plain', body: LONG_LIST },
  [MISSING_URL]: { status: 404, contentType: 'text/plain', body: 'missing' },
};

// The two sources of the catalog: the second one's db_ids are approximate until they are opened.
const CATALOG_ROUTES = {
  'https://raw.githubusercontent.com/theypsilon/Update_All_MiSTer/master/src/update_all/databases.py': {
    contentType: 'text/plain',
    body: `self.alpha = Database(db_id='alpha', db_url='${NEW_URL}', title='Alpha for everyone')`,
  },
  'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/main/README.md': {
    contentType: 'text/plain',
    body: `| [Another one](other/) | More | [Inspect](https://theypsilon.github.io/DB-Inspector_MiSTer/#db=${OTHER_URL}) |`,
  },
};

const DIFFERENCES = ['cores', '− gone.rbf', 'games', '+ hacks', '+ new.rom', '≠ changed.rom'];
const EVERYTHING = ['cores', '− gone.rbf', 'kept.rbf', 'games', '+ hacks', '+ new.rom', '≠ changed.rom'];
const COMPARED = `#db=${OLD_URL}&db=${NEW_URL}&compare`;

let app;
afterEach(() => app?.close());

// Opens one database, then another one to compare with it, from the question.
async function openComparison(first = OLD_URL, second = NEW_URL) {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(first);
  await app.fetch(second);
  await app.compare();
  return app;
}

test('a database opened while another is loaded can be compared with it: the page shows what differs', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.fetch(NEW_URL);
  assert.equal(app.prompt.kind, 'loadMode');
  assert.equal(app.prompt.canCombine, true);
  await app.compare();

  // Two versions of a database share its db_id, which combining them would ask about.
  assert.equal(app.prompt, null);
  assert.equal(app.view.heading, '2 compared databases');
  assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.view.combined, null);
  assert.deepEqual(app.view.collisions, []);
  assert.equal(app.hash, COMPARED);

  // Back shows the first one alone again, and forward compares them again.
  await app.back();
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.view.comparison, null);
  await app.forward();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, COMPARED);
});

test('Compare, on a loaded database, opens a dialog to choose what to compare it with', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
  assert.equal(app.compareDialog.status, 'Choose one more database.');
  assert.equal(app.compareDialog.canCompare, false);
  assert.equal(app.hash, `#db=${OLD_URL}&compare`);
  await app.press('compareChosen');

  // One that cannot be opened leaves its place free, and its URL in the box.
  await app.compareDialog.addUrl(MISSING_URL);
  assert.match(app.compareDialog.error, /^https:\/\/example\.com\/compare\/missing\.json: .*404/);
  assert.equal(app.compareDialog.url, MISSING_URL);
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);

  await app.compareDialog.addUrl(NEW_URL);
  assert.equal(app.compareDialog.error, '');
  assert.equal(app.compareDialog.url, '');
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  assert.equal(app.compareDialog.status, 'Ready to compare, or add another.');
  // Nothing changes until Compare.
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.view.comparison, null);
  assert.equal(app.hash, `#db=${OLD_URL}&compare`);

  await app.compareDialog.compare();
  assert.equal(app.compareDialog, null);
  assert.equal(app.prompt, null);
  assert.equal(app.errorMessage, '');
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, COMPARED);
});

test('the dialog opens with no database too, from the start page and from its link', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.press('openCompareDialog');
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
  assert.equal(app.compareDialog.status, 'Choose two to four databases.');
  // The address is the dialog's, to share or reload.
  assert.equal(app.hash, '#compare');
  assert.equal(app.compareDialog.link, '#compare');
  assert.equal(app.historyLength, 1);
  await app.reload();
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
  assert.equal(app.errorMessage, '');

  await app.compareDialog.addUrl(OLD_URL);
  assert.equal(app.compareDialog.link, `#db=${OLD_URL}&compare`);
  await app.compareDialog.addUrl(NEW_URL);
  assert.equal(app.compareDialog.link, COMPARED);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, COMPARED);
  assert.equal(app.historyLength, 2);

  // Back returns to the dialog, and forward to the comparison.
  await app.back();
  assert.equal(app.view.heading, null);
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
  await app.forward();
  assert.equal(app.compareDialog, null);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  // A link typed over another page opens it as well.
  await app.openLink('#compare');
  assert.equal(app.view.heading, null);
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
});

test('the link of the dialog can bring a database, and the FILTER to compare with', async () => {
  app = await openApp(`/#db=${OLD_URL}&compare&filter=console`, { routes: ROUTES });
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.view.comparison, null);
  assert.equal(app.filter, 'console');
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
  await app.compareDialog.addUrl(NEW_URL);
  await app.compareDialog.compare();
  assert.equal(app.sharedFilter, 'console');
  assert.deepEqual(app.view.compared.files, ['games', '+ hacks', '+ new.rom', '≠ changed.rom']);
  assert.equal(app.hash, `${COMPARED}&filter=console`);

  // Without a database, the same.
  await app.openLink('#compare&filter=arcade');
  await app.compareDialog.addUrl(OLD_URL);
  await app.compareDialog.addUrl(NEW_URL);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf']);
  app.close();

  app = await openApp('/#compare&filter=arcade', { routes: ROUTES });
  await app.compareDialog.addUrl(OLD_URL);
  await app.compareDialog.addUrl(NEW_URL);
  await app.compareDialog.compare();
  assert.equal(app.hash, `${COMPARED}&filter=arcade`);

  // A database that cannot be opened has only its error to show.
  await app.openLink(`#db=${MISSING_URL}&compare`);
  assert.equal(app.compareDialog, null);
  assert.match(app.errorMessage, /404/);
});

test('a link opened while the one before it loads its database does not open the dialog of that one', async () => {
  const old = Promise.withResolvers();
  app = await openApp('/', { routes: { ...ROUTES, [OLD_URL]: old.promise } });
  await app.openLink(`#db=${OLD_URL}&compare`);
  // The same database, no longer to compare.
  app.browser.routes[OLD_URL] = ROUTES[OLD_URL];
  await app.openLink(`#db=${OLD_URL}`);
  old.resolve(ROUTES[OLD_URL]);
  await app.settle();
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.compareDialog, null);

  // Nor does it go into the dialog of the other link.
  const again = Promise.withResolvers();
  app.browser.routes[OLD_URL] = again.promise;
  await app.openLink(`#db=${OLD_URL}&compare`);
  await app.openLink(`#db=${NEW_URL}&compare`);
  assert.deepEqual(app.compareDialog.sources, [NEW_URL]);
  again.resolve(ROUTES[OLD_URL]);
  await app.settle();
  assert.ok(!app.compareDialog?.sources.includes(OLD_URL));
});

test('the dialog of a link, opened and closed while its database loads, does not open again', async () => {
  const held = holdBack(ROUTES, OLD_URL);
  app = await openApp(`/#db=${OLD_URL}&compare`, { routes: held.routes });
  await app.press('openCompareDialog');
  await app.press('closeCompareDialog');
  held.answer(OLD_URL);
  await app.settle();
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.compareDialog, null);
  assert.equal(app.hash, `#db=${OLD_URL}`);
});

test('the databases to compare can come from files, a list or the catalog', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  await app.compareDialog.addFiles(file('new.json', NEW));
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  // Uploads cannot be shared, so the links show the other database alone.
  assert.equal(app.compareDialog.link, `#db=${OLD_URL}&compare`);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, `#db=${OLD_URL}`);

  // A list with more databases than free places is shown in place of the catalog, to choose from it. One
  // that waited on the page to be chosen from is over once something else is compared.
  await app.fetch(NEW_URL);
  await app.loadAlone();
  await app.fetch(LIST_URL);
  await app.press('closeChoicePicker');
  assert.notEqual(app.view.choice, null);
  await app.press('compareLoaded');
  await app.compareDialog.addUrl(LONG_LIST_URL);
  assert.equal(app.compareDialog.source, LONG_LIST_URL);
  assert.equal(app.compareDialog.url, '');
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
  assert.deepEqual(app.compareDialog.names, ['alpha', 'other', 'one', 'two', 'three']);
  assert.deepEqual(app.compareDialog.chosen, []);
  await app.compareDialog.click('alpha');
  assert.deepEqual(app.compareDialog.chosen, ['alpha']);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
  assert.equal(app.hash, `#db=${NEW_URL}&db=${OLD_URL}&compare`);
  assert.equal(app.view.choice, null);

  // The catalog has every database opened so far. The one left alone is the page's, in the URL box too.
  await app.press('removeCompared', 1);
  assert.equal(app.databaseUrl, NEW_URL);
  assert.equal(app.state.compare, null);
  await app.press('compareLoaded');
  assert.deepEqual(app.compareDialog.chosen, app.compareDialog.names.filter((name) => name.includes('new.json')));
  await app.compareDialog.click('other');
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
});

test('the list the dialog shows gives way to the catalog, and its filters wait for Combine', async () => {
  app = await openApp('/#compare', { routes: ROUTES });
  await app.compareDialog.addUrl(LONG_LIST_URL);
  assert.equal(app.compareDialog.source, LONG_LIST_URL);
  assert.equal(app.compareDialog.names.length, 5);
  await app.press('showCompareCatalog');
  assert.equal(app.compareDialog.source, null);
  // The list's databases have joined the catalog.
  assert.deepEqual(
    app.compareDialog.names,
    ['old.json (alpha)', 'other.json (other)', 'one.json (one)', 'two.json (two)', 'three.json (three)'].map((name) => `example.com / compare / ${name}`),
  );
  await app.compareDialog.addUrl(LONG_LIST_URL);
  await app.compareDialog.click('alpha');
  await app.compareDialog.click('other');
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
  // They would hide some of what differs. [mister]'s is not the user's to choose here, as in the list's picker.
  assert.equal(app.sharedFilter, '');
  await app.press('combineCompared');
  assert.equal(app.ownFilter('alpha'), '!beta');
  assert.equal(app.ownFilter('other'), 'arcade');
});

test('the catalog of the dialog has the versions of a database: its own, and those opened from other URLs', async () => {
  app = await openApp('/#compare', { routes: { ...ROUTES, ...CATALOG_ROUTES } });
  const everyone = 'Alpha for everyone (alpha)';
  assert.deepEqual(app.compareDialog.names, [everyone, 'Another one (MultiDatabases/compare)']);

  // In the page's catalog, the one opened from another URL takes its place.
  await app.compareDialog.addUrl(OLD_URL);
  assert.deepEqual(app.catalog.options.map(({ dbUrl }) => dbUrl), [OLD_URL, OTHER_URL]);
  const opened = 'example.com / compare / old.json (alpha)';
  assert.deepEqual(app.compareDialog.names, [opened, everyone, 'Another one (MultiDatabases/compare)']);
  assert.deepEqual(app.compareDialog.chosen, [opened]);
  await app.compareDialog.click(everyone);
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  assert.deepEqual(app.compareDialog.chosen, [opened, everyone]);
  // One with an approximate db_id has its own once it is read, in the same place of the list.
  await app.compareDialog.click('Another one');
  assert.deepEqual(app.compareDialog.places, ['A alpha (first)', 'B alpha (second)', 'C other', 'another']);
  assert.deepEqual(app.compareDialog.names, [opened, everyone, 'Another one (other)']);
  assert.deepEqual(app.compareDialog.chosen, [opened, everyone, 'Another one (other)']);
  // Its checkbox takes it out again.
  await app.compareDialog.click('Another one');
  assert.deepEqual(app.compareDialog.chosen, [opened, everyone]);
  await app.compareDialog.compare();
  assert.equal(app.hash, COMPARED);

  // Uploads are there by the name of their file, and can be chosen again.
  await app.openLink('#compare');
  await app.compareDialog.addFiles(file('mine.json', OLD));
  const [uploaded] = app.compareDialog.names;
  assert.equal(uploaded, 'Uploaded: mine.json (alpha)');
  assert.deepEqual(app.compareDialog.chosen, [uploaded]);
  assert.deepEqual(app.compareDialog.sources, ['mine.json']);
  await app.compareDialog.click(uploaded);
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
  await app.compareDialog.click(uploaded);
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
  assert.deepEqual(app.compareDialog.sources, ['mine.json']);
});

test('a list with as many databases as free places fills them, without the ones that are there already', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  await app.compareDialog.addUrl(FOUR_LIST_URL);
  const four = ['A alpha', 'B other', 'C one', 'D two'];
  assert.deepEqual(app.compareDialog.places, four);
  assert.equal(app.compareDialog.source, null);
  assert.equal(app.compareDialog.url, '');
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, four);
  assert.equal(app.hash, `#db=${OLD_URL}&db=${OTHER_URL}&db=${ONE_URL}&db=${TWO_URL}&compare`);

  // Into an empty dialog go all of them, in the list's order.
  await app.openLink('#compare');
  await app.compareDialog.addUrl(FOUR_LIST_URL);
  assert.deepEqual(app.compareDialog.places, four);

  // A list with fewer leaves places free.
  await app.openLink('#compare');
  await app.compareDialog.addUrl(LIST_URL);
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+ other', 'another']);

  // One with more offers them all to choose from, and none joins by itself.
  await app.openLink('#compare');
  await app.compareDialog.addUrl(NEW_URL);
  await app.compareDialog.addUrl(FOUR_LIST_URL);
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
  assert.equal(app.compareDialog.source, FOUR_LIST_URL);
  assert.equal(app.compareDialog.entries.length, 4);
});

test('a list opened while one of its databases is being read does not bring that one twice', async () => {
  const other = Promise.withResolvers();
  app = await openApp('/#compare', { routes: { ...ROUTES, [OTHER_URL]: other.promise } });
  await app.compareDialog.addUrl(OTHER_URL);
  await app.compareDialog.addUrl(FOUR_LIST_URL);
  assert.deepEqual(app.compareDialog.sources, [OTHER_URL, OLD_URL, ONE_URL, TWO_URL]);
  other.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.deepEqual(app.compareDialog.places, ['A other', 'B alpha', 'C one', 'D two']);
});

test('a list that leads to itself says so, and one that leads to a database opens it', async () => {
  const LOOP_URL = 'https://example.com/compare/loop.ini';
  const NEXT_URL = 'https://example.com/compare/next.ini';
  const list = (dbId, url) => ({ contentType: 'text/plain', body: `[${dbId}]\ndb_url=${url}\n` });
  app = await openApp('/#compare', { routes: { ...ROUTES, [LOOP_URL]: list('loop', LOOP_URL), [NEXT_URL]: list('alpha', OLD_URL) } });
  await app.compareDialog.addUrl(LOOP_URL);
  assert.equal(app.compareDialog.error, `Detected a loop while following linked databases from ${LOOP_URL}.`);
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
  await app.compareDialog.addUrl(NEXT_URL);
  assert.equal(app.compareDialog.error, '');
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
});

test('when several databases of a list cannot be read, the dialog says so of each', async () => {
  const GONE_URL = 'https://example.com/compare/gone.json';
  const body = `[one]\ndb_url=${MISSING_URL}\n\n[two]\ndb_url=${GONE_URL}\n`;
  app = await openApp('/#compare', { routes: { ...ROUTES, [GONE_URL]: ROUTES[MISSING_URL], [LIST_URL]: { contentType: 'text/plain', body } } });
  await app.compareDialog.addUrl(LIST_URL);
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
  for (const url of [MISSING_URL, GONE_URL]) {
    assert.equal(app.compareDialog.error.split(url).length, 2, app.compareDialog.error);
  }
});

test('files and folders offer the databases found in them, and a file that is not one says why', async () => {
  app = await openApp('/#compare', { routes: ROUTES });
  await app.compareDialog.addFiles(file('old.json', OLD), file('new.json', NEW));
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  // A folder with more databases than places lists them, under its [mister] filter.
  await app.openLink('#compare');
  await app.compareDialog.drop(
    droppedEntries({ 'sd/old.json': OLD, 'sd/deep/new.json': NEW, 'sd/other.json': OTHER, 'sd/one.json': ONE, 'sd/two.json': TWO, 'sd/readme.md': 'text' }),
  );
  assert.equal(app.compareDialog.source, 'sd');
  assert.deepEqual(app.compareDialog.names, ['alpha (sd/deep/new.json)', 'alpha (sd/old.json)', 'one (sd/one.json)', 'other (sd/other.json)', 'two (sd/two.json)']);
  await app.compareDialog.click('old.json');
  await app.compareDialog.click('new.json');
  assert.deepEqual(app.compareDialog.chosen, ['alpha (sd/deep/new.json)', 'alpha (sd/old.json)']);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  // The databases of a list among them join the catalog.
  await app.openLink('#compare');
  await app.compareDialog.drop(droppedEntries({ 'sd/downloader.ini': LONG_LIST, 'sd/new.json': NEW }));
  assert.equal(app.compareDialog.names.length, 6);
  await app.press('showCompareCatalog');
  assert.deepEqual(
    app.catalog.options.map(({ dbUrl }) => dbUrl).filter((url) => url.startsWith('https:')),
    [OLD_URL, OTHER_URL, ONE_URL, TWO_URL, THREE_URL],
  );

  await app.openLink('#compare');
  await app.compareDialog.addFiles(file('notes.json', 'not a database'));
  assert.match(app.compareDialog.error, /^Could not parse JSON inside notes\.json/);
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
  await app.compareDialog.drop(droppedEntries({ 'empty/readme.md': 'text' }));
  assert.equal(app.compareDialog.error, 'No databases found in empty.');
  await app.compareDialog.addFiles(file('one.txt', 'one'), file('two.txt', 'two'));
  assert.equal(app.compareDialog.error, 'No databases found in 2 items.');
  await app.compareDialog.addFiles();
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
});

test('a database that cannot be read leaves its place free, and the others as they were', async () => {
  const missing = Promise.withResolvers();
  const list = { contentType: 'text/plain', body: `[missing]\ndb_url=${MISSING_URL}\n` };
  app = await openApp('/', { routes: { ...ROUTES, [MISSING_URL]: missing.promise, [LIST_URL]: list } });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  await app.compareDialog.addUrl(NEW_URL);
  const two = ['− alpha (first)', '+ alpha (second)', 'another'];
  await app.compareDialog.addUrl(MISSING_URL);
  assert.deepEqual(app.compareDialog.places, ['A alpha (first)', 'B alpha (second)', `C ${MISSING_URL} …`, 'another']);
  assert.equal(app.compareDialog.status, 'Reading 1 database…');
  assert.equal(app.compareDialog.canCompare, false);
  missing.resolve(ROUTES[MISSING_URL]);
  await app.settle();
  assert.deepEqual(app.compareDialog.places, two);
  assert.match(app.compareDialog.error, /404/);
  assert.equal(app.compareDialog.canCompare, true);
  // Also when it is the only one of a list.
  await app.compareDialog.addUrl(LIST_URL);
  assert.match(app.compareDialog.error, /404/);
  assert.deepEqual(app.compareDialog.places, two);
  // What went wrong is over once a place changes.
  await app.compareDialog.remove(1);
  assert.equal(app.compareDialog.error, '');
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
});

test('once every place is taken, no more databases go into the dialog until one is removed', async () => {
  const two = Promise.withResolvers();
  app = await openApp(`/#db=${OLD_URL}&compare`, { routes: { ...ROUTES, [TWO_URL]: two.promise } });
  await app.compareDialog.addUrl(NEW_URL);
  await app.compareDialog.addUrl(ONE_URL);
  assert.equal(app.compareDialog.full, false);
  // One being read has its place already.
  await app.compareDialog.addUrl(TWO_URL);
  assert.equal(app.compareDialog.full, true);
  const places = ['A alpha (first)', 'B alpha (second)', 'C one'];
  const requested = app.browser.requests.length;
  const ways = [
    () => app.compareDialog.addFiles(file('other.json', OTHER)),
    () => app.compareDialog.drop(droppedEntries({ 'sd/other.json': OTHER })),
    () => app.compareDialog.addUrl(OTHER_URL),
  ];
  for (const add of ways) {
    await add();
    assert.equal(app.compareDialog.error, 'Four is the most: remove one to add another.');
    assert.deepEqual(app.compareDialog.places, [...places, `D ${TWO_URL} …`]);
  }
  assert.equal(app.browser.requests.length, requested);
  // Its URL waits in the box, and the databases there can be compared.
  assert.equal(app.compareDialog.url, OTHER_URL);
  two.resolve(ROUTES[TWO_URL]);
  await app.settle();
  assert.deepEqual(app.compareDialog.places, [...places, 'D two']);
  assert.equal(app.compareDialog.status, 'Ready to compare. Four is the most: remove one to add another.');
  assert.equal(app.compareDialog.canCompare, true);

  // One that is there can be taken out by its checkbox, which leaves room for another.
  await app.compareDialog.click('one.json');
  assert.equal(app.compareDialog.error, '');
  assert.equal(app.compareDialog.full, false);
  await app.compareDialog.addUrl(OTHER_URL);
  assert.deepEqual(app.compareDialog.places, ['A alpha (first)', 'B alpha (second)', 'C two', 'D other']);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B alpha (second)', 'C two', 'D other']);
});

test('a database removed from the dialog, or still being read when it closes, is not compared', async () => {
  const [other, list, missing] = [OTHER_URL, LIST_URL, MISSING_URL].map(() => Promise.withResolvers());
  app = await openApp('/', { routes: { ...ROUTES, [OTHER_URL]: other.promise, [LIST_URL]: list.promise, [MISSING_URL]: missing.promise } });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  // Nor the databases of a list, and what went wrong is not said.
  for (const [url, response] of [[LIST_URL, list], [MISSING_URL, missing]]) {
    await app.compareDialog.addUrl(url);
    await app.compareDialog.remove(1);
    response.resolve(ROUTES[url]);
    await app.settle();
    assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
    assert.equal(app.compareDialog.source, null);
    assert.equal(app.compareDialog.error, '');
  }

  await app.compareDialog.addUrl(OTHER_URL);
  await app.compareDialog.remove(1);
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
  // Its URL can be read again.
  assert.equal(app.compareDialog.url, OTHER_URL);
  await app.compareDialog.addUrl(NEW_URL);
  other.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)', 'another']);

  // The ones after it move up. A checked entry is taken out by its checkbox too.
  await app.compareDialog.remove(0);
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
  assert.equal(app.compareDialog.link, `#db=${NEW_URL}&compare`);
  await app.compareDialog.click('new.json');
  assert.deepEqual(app.compareDialog.places, ['−', '+']);
  assert.equal(app.view.heading, 'alpha');

  const late = Promise.withResolvers();
  app.browser.routes[OTHER_URL] = late.promise;
  await app.compareDialog.addUrl(OTHER_URL);
  await app.press('closeCompareDialog');
  late.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.equal(app.compareDialog, null);
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.errorMessage, '');
});

test('the URL box is empty once its database is read, unless another was typed meanwhile', async () => {
  const other = Promise.withResolvers();
  app = await openApp('/#compare', { routes: { ...ROUTES, [OTHER_URL]: other.promise } });
  await app.compareDialog.addUrl(OTHER_URL);
  await app.press('setCompareUrl', NEW_URL);
  other.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.deepEqual(app.compareDialog.places, ['− other', '+']);
  assert.equal(app.compareDialog.url, NEW_URL);
  await app.compareDialog.addUrl(NEW_URL);
  assert.equal(app.compareDialog.url, '');
});

test('the dialog can be closed, which leaves the page as it was, and Back closes it too', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.press('openCompareDialog');
  await app.press('closeCompareDialog');
  assert.equal(app.compareDialog, null);
  assert.equal(app.hash, '');

  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  await app.press('closeCompareDialog');
  assert.equal(app.hash, `#db=${OLD_URL}`);
  // What is opened next asks again.
  await app.fetch(NEW_URL);
  assert.equal(app.prompt.kind, 'loadMode');
  await app.loadAlone();

  // Escape closes it as well.
  await app.press('compareLoaded');
  await app.compareDialog.addUrl(OLD_URL);
  await app.escape();
  assert.equal(app.compareDialog, null);
  assert.equal(app.hash, `#db=${NEW_URL}`);
  assert.equal(app.view.heading, 'alpha');

  await app.press('compareLoaded');
  await app.back();
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.compareDialog, null);

  // Back to the start page too, and from its own link.
  await app.press('compareLoaded');
  await app.back();
  assert.equal(app.view.heading, null);
  assert.equal(app.compareDialog, null);
  await app.openLink('#compare');
  await app.back();
  assert.equal(app.compareDialog, null);
});

test('what arrives while the dialog is open, to be shown on the page, closes it', async () => {
  const list = Promise.withResolvers();
  app = await openApp('/', { routes: { ...ROUTES, [LIST_URL]: list.promise } });
  await app.fetch(LIST_URL);
  await app.press('openCompareDialog');
  list.resolve(ROUTES[LIST_URL]);
  await app.settle();
  assert.equal(app.view.heading, null);
  assert.equal(app.compareDialog, null);

  const choice = app.openChoice();
  assert.equal(choice.openLabel, 'Open 2 selected databases');
  await choice.open();
  assert.equal(app.view.heading, '2 combined databases');
  app.close();

  const other = Promise.withResolvers();
  app = await openApp('/', { routes: { ...ROUTES, [OTHER_URL]: other.promise } });
  await app.fetch(OTHER_URL);
  await app.press('openCompareDialog');
  other.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.equal(app.view.heading, 'other');
  assert.equal(app.compareDialog, null);
  assert.equal(app.hash, `#db=${OTHER_URL}`);
});

test('the loaded database, chosen again to compare, is compared with what its URL holds now', async () => {
  const routes = { ...ROUTES };
  app = await openApp('/', { routes });
  await app.fetch(OLD_URL);
  routes[OLD_URL] = { body: NEW };
  await app.press('compareLoaded');
  await app.compareDialog.addUrl(OLD_URL);
  // The browser's cached copy would be the loaded one.
  assert.equal(app.browser.requests.at(-1).init.cache, 'no-cache');
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  // Its entry is both of them: its checkbox takes them out one by one.
  assert.equal(app.compareDialog.chosen.length, 1);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  // One chosen in the dialog is read again too.
  await app.openLink('#compare');
  await app.compareDialog.addUrl(NEW_URL);
  assert.equal(app.browser.requests.at(-1).init.cache, undefined);
  await app.compareDialog.addUrl(NEW_URL);
  assert.equal(app.browser.requests.at(-1).init.cache, 'no-cache');
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)', 'another']);
});

test('combined databases can be compared, and compared ones combined, with the filters they had', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.fetch(OTHER_URL);
  await app.combine();
  await app.typeSharedFilter('console');
  await app.giveOwnFilter('other');
  await app.typeOwnFilter('other', 'arcade');
  const combinedHash = app.hash;

  await app.press('compareLoaded');
  assert.equal(app.view.heading, '2 compared databases');
  // Both get the same FILTER: an own filter would hide from one what the other shows.
  assert.deepEqual(app.view.compared.files, ['games', '+ hacks', '+ new.rom', '≠ changed.rom']);
  assert.equal(app.hash, `#db=${OLD_URL}&db=${OTHER_URL}&compare&filter=console`);

  await app.press('combineCompared');
  assert.equal(app.view.heading, '2 combined databases');
  assert.equal(app.ownFilter('other'), 'arcade');
  assert.equal(app.hash, combinedHash);
  await app.back();
  assert.equal(app.view.heading, '2 compared databases');

  // As many as can be compared are, at once.
  await app.openLink(`#db=${OLD_URL}&db=${OTHER_URL}&db=${ONE_URL}&db=${TWO_URL}`);
  assert.equal(app.view.heading, '4 combined databases');
  await app.press('compareLoaded');
  assert.equal(app.view.heading, '4 compared databases');
  assert.equal(app.compareDialog, null);

  // Two versions of a database cannot be combined.
  await app.fetch(OLD_URL);
  await app.loadAlone();
  await app.fetch(NEW_URL);
  await app.compare();
  await app.press('combineCompared');
  assert.equal(app.view.heading, '2 compared databases');
});

test('two databases ticked in a picker are compared with each other, in place of the loaded ones', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(LIST_URL);
  let list = app.openChoice();
  assert.deepEqual(list.selectedDbIds, ['alpha', 'other']);
  assert.equal(list.canCompare, true);
  await list.compare();

  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
  // The list's [mister] filter becomes the comparison's FILTER; the filter of a section waits for Combine.
  assert.equal(app.sharedFilter, 'arcade');
  assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf']);
  assert.equal(app.hash, `#db=${OLD_URL}&db=${OTHER_URL}&compare&filter=arcade`);
  await app.press('combineCompared');
  assert.equal(app.ownFilter('alpha'), '!beta');

  // With databases loaded, it asks nothing: Back leads to them.
  await app.fetch(LIST_URL);
  list = app.openChoice();
  list.setMister(null);
  list.uncheck('other');
  assert.equal(list.canCompare, false);
  list.check('other');
  await list.compare();
  assert.equal(app.prompt, null);
  assert.equal(app.view.heading, '2 compared databases');
  await app.back();
  assert.equal(app.view.heading, '2 combined databases');
});

test('two databases ticked in the catalog are compared under the FILTER the user typed', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.fetch(OTHER_URL);
  await app.loadAlone();
  const compareBoth = async () => {
    const catalog = app.openCatalog();
    catalog.names.filter((name) => /alpha|other/.test(name)).forEach((name) => catalog.check(name));
    await catalog.compare();
  };
  await app.typeFilter('arcade');
  await compareBoth();
  // In the catalog's order, which starts with the last one opened.
  assert.deepEqual(app.view.cards, ['− other', '+ alpha']);
  assert.equal(app.sharedFilter, 'arcade');
  assert.deepEqual(app.view.compared.files, ['cores', '+ gone.rbf']);

  // Not under a default: the FILTER of a database that hides its console files is not the user's.
  await app.press('removeCompared', 1);
  await app.typeFilter('!console');
  await compareBoth();
  assert.equal(app.sharedFilter, '');
});

test('two databases with the same db_id, which a picker does not select together, can be compared', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.addFiles(file('old.json', OLD), file('new.json', NEW));
  await app.openUploads();
  const picker = app.openChoice();
  assert.deepEqual(picker.selected, ['alpha (old.json)']);
  picker.click('alpha (new.json)');
  assert.equal(picker.conflict.incoming.origin, 'new.json');
  await picker.compareConflict();

  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.deepEqual(app.uploads.rows, []);
  assert.equal(app.hash, '');
});

test('two to four uploaded databases are compared from the Upload card, in the order they were added', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.addFiles(file('old.json', OLD));
  assert.equal(app.uploads.compare, undefined);
  await app.addFiles(file('new.json', NEW));
  assert.equal(app.uploads.compare, 'Compare the two databases');
  await app.press('compareUploads');

  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.deepEqual(app.uploads.rows, []);

  await app.addFiles(file('old.json', OLD), file('other.json', OTHER), file('new.json', NEW));
  assert.equal(app.uploads.compare, 'Compare the three databases');
  await app.press('compareUploads');
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B other', 'C alpha (third)']);

  await app.addFiles(file('old.json', OLD), file('new.json', NEW), file('other.json', OTHER), file('one.json', ONE), file('two.json', TWO));
  assert.equal(app.uploads.compare, undefined);
  assert.equal(app.uploads.open, 'Open 5 databases…');
});

test('the two databases of an uploaded list are compared from the Upload card, under its filter, and join the catalog', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.addFiles(file('downloader.ini', ROUTES[LIST_URL].body));
  assert.equal(app.uploads.compare, 'Compare the two databases');
  await app.press('compareUploads');

  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
  assert.equal(app.sharedFilter, 'arcade');
  assert.deepEqual(app.uploads.rows, []);
  assert.equal(app.openCatalog().names.filter((name) => /alpha|other/.test(name)).length, 2);
});

test('a link opens a comparison, which can show everything, and hold databases with the same db_id', async () => {
  app = await openApp(`/#db=${OLD_URL}&db=${NEW_URL}&compare=all&filter=console`, { routes: ROUTES });
  assert.equal(app.view.heading, '2 compared databases');
  assert.deepEqual(app.view.compared.files, ['games', '+ hacks', '+ new.rom', '≠ changed.rom']);
  assert.equal(app.sharedFilter, 'console');
  assert.equal(app.historyLength, 1);

  await app.clearSharedFilter();
  assert.deepEqual(app.view.compared.files, EVERYTHING);
  assert.equal(app.hash, `#db=${OLD_URL}&db=${NEW_URL}&compare=all`);
  await app.press('showComparedDifferences', true);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, COMPARED);
  await app.press('showComparedDifferences', false);
  assert.equal(app.hash, `#db=${OLD_URL}&db=${NEW_URL}&compare=all`);
  // How much of it shows is not a step to go back to.
  assert.equal(app.historyLength, 1);

  await app.openLink(COMPARED);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  await app.reload();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
});

test('a linked comparison says what it left out, and shows the only database it could open alone', async () => {
  const four = `#${[OLD_URL, NEW_URL, OTHER_URL, ONE_URL].map((url) => `db=${url}`).join('&')}`;
  app = await openApp(`/${four}&db=${TWO_URL}&compare`, { routes: ROUTES });
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B alpha (second)', 'C other', 'D one']);
  assert.equal(app.errorMessage, `Only four databases can be compared at a time, so ${TWO_URL} was not opened.`);
  assert.ok(!app.browser.requests.some(({ url }) => url === TWO_URL));
  assert.equal(app.hash, `${four}&compare`);
  await app.openLink(`${four}&db=${TWO_URL}&db=${THREE_URL}&compare`);
  assert.equal(app.errorMessage, `Only four databases can be compared at a time, so ${TWO_URL} and ${THREE_URL} were not opened.`);

  await app.openLink(`#db=${MISSING_URL}&db=${NEW_URL}&compare&filter=console`);
  assert.equal(app.view.heading, 'alpha');
  assert.match(app.errorMessage, /404/);
  assert.equal(app.filter, 'console');
  assert.equal(app.hash, `#db=${NEW_URL}&filter=console`);
});

test('a comparison has one FILTER: what the user typed goes with it, and defaults do not', async () => {
  // The other database hides its console files by default; the comparison shows them.
  await openComparison(OTHER_URL, OLD_URL);
  assert.equal(app.sharedFilter, '');
  assert.deepEqual(app.view.cards, ['− other', '+ alpha']);
  assert.ok(app.view.compared.files.includes('− new.rom'));
  assert.equal(app.hash, `#db=${OTHER_URL}&db=${OLD_URL}&compare`);

  await app.typeSharedFilter('arcade');
  assert.deepEqual(app.view.compared.files, ['cores', '+ gone.rbf']);
  assert.equal(app.hash, `#db=${OTHER_URL}&db=${OLD_URL}&compare&filter=arcade`);

  // Closing one side leaves the other alone, with the FILTER they had.
  await app.press('removeCompared', 0);
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.filter, 'arcade');
  assert.equal(app.hash, `#db=${OLD_URL}&filter=arcade`);
  await app.fetch(NEW_URL);
  await app.compare();
  assert.equal(app.sharedFilter, 'arcade');
  assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf']);

  // Typed a moment before, too: the link does not have it yet.
  await app.typeSharedFilter('console', { pause: false });
  await app.press('removeCompared', 1);
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.filter, 'console');
  await app.fetch(NEW_URL);
  await app.compare();

  // Without one, a database alone gets its default back.
  await app.clearSharedFilter();
  await app.fetch(OTHER_URL);
  await app.loadAlone();
  assert.equal(app.filter, '!console');
});

test('the databases can trade places, without a new step in the history', async () => {
  await openComparison();
  const { historyLength } = app;
  await app.press('showComparedDifferences', false);
  await app.press('swapCompared');

  assert.deepEqual(app.view.compared.files, ['cores', '+ gone.rbf', 'kept.rbf', 'games', '− hacks', '− new.rom', '≠ changed.rom']);
  assert.equal(app.hash, `#db=${NEW_URL}&db=${OLD_URL}&compare=all`);
  assert.equal(app.historyLength, historyLength);
});

test('the page gets fresh rows for each view of the databases: combined, compared, all of it, or filtered', async () => {
  app = await openApp(`/#db=${OLD_URL}&db=${OTHER_URL}`, { routes: ROUTES });
  const keys = [selectInspectionKey(app.state)];
  const bases = [selectInspectionKeyBase(app.state)];
  const steps = [
    () => app.press('compareLoaded'),
    () => app.press('showComparedDifferences', false),
    () => app.typeSharedFilter('arcade'),
  ];
  for (const step of steps) {
    await step();
    keys.push(selectInspectionKey(app.state));
    bases.push(selectInspectionKeyBase(app.state));
  }
  assert.equal(new Set(keys).size, 4);
  // To compare them is to look at something else, which the link's anchor is followed in again; how
  // much of it shows, and its FILTER, are not.
  assert.deepEqual(bases.map((base) => bases.indexOf(base)), [0, 1, 1, 1]);
});

test('the files of compared databases are counted once, whatever their FILTER leaves', async () => {
  await openComparison();
  assert.equal(countLoadedFiles(app.state.databases, { comparing: true }), 4);
  await app.typeSharedFilter('arcade');
  assert.equal(countLoadedFiles(app.state.databases, { comparing: true }), 4);
  assert.equal(app.view.comparison.summary.files.total, 2);
  // As one database, or combined, a comparison of none is nothing.
  assert.equal(countLoadedFiles([], { comparing: true }), 0);
});

test('a comparison that is full only offers to load a new database alone', async () => {
  const hash = `#db=${OLD_URL}&db=${NEW_URL}&db=${ONE_URL}&db=${TWO_URL}&compare`;
  app = await openApp(`/${hash}`, { routes: ROUTES });
  await app.fetch(OTHER_URL);
  assert.equal(app.prompt.kind, 'loadMode');
  assert.equal(app.prompt.canCombine, false);
  assert.equal(app.prompt.canCompare, false);
  await app.cancelLoad();
  assert.equal(app.view.heading, '4 compared databases');

  // Compare, on it, has no place for another.
  await app.press('compareLoaded');
  assert.equal(app.compareDialog, null);
  assert.equal(app.hash, hash);
  await app.fetch(OTHER_URL);
  await app.loadAlone();
  assert.equal(app.view.heading, 'other');
  assert.equal(app.view.comparison, null);

  // One with room for one more does not offer to compare it with two.
  await app.openLink(`#db=${OLD_URL}&db=${NEW_URL}&db=${ONE_URL}&compare`);
  await app.fetch(OTHER_URL);
  assert.equal(app.prompt.canCompare, true);
  await app.cancelLoad();
  await app.addFiles(file('two.json', TWO), file('three.json', THREE));
  await app.openUploads();
  await app.openChoice().open();
  assert.equal(app.prompt.incomingCount, 2);
  assert.equal(app.prompt.canCompare, false);
});

test('of two databases added to a comparison at once, the one that arrives after it filled up stays out, and says so', async () => {
  const [one, two] = [Promise.withResolvers(), Promise.withResolvers()];
  app = await openApp(`/#db=${OLD_URL}&db=${NEW_URL}&db=${OTHER_URL}&compare`, {
    routes: { ...ROUTES, [ONE_URL]: one.promise, [TWO_URL]: two.promise },
  });
  // The catalog has the list's databases, chosen or not.
  await app.fetch(FOUR_LIST_URL);
  await app.openChoice().close();
  for (const [name, url] of [['one.json', ONE_URL], ['two.json', TWO_URL]]) {
    const catalog = app.openCatalog();
    catalog.click(catalog.names.find((candidate) => candidate.includes(name)));
    await catalog.open();
    await app.compare();
    assert.equal(app.state.addingMessage, `Fetching ${url}...`);
  }

  two.resolve(ROUTES[TWO_URL]);
  await app.settle();
  const four = ['A alpha (first)', 'B alpha (second)', 'C other', 'D two'];
  assert.deepEqual(app.view.cards, four);
  assert.equal(app.errorMessage, '');
  one.resolve(ROUTES[ONE_URL]);
  await app.settle();
  assert.deepEqual(app.view.cards, four);
  assert.equal(app.errorMessage, `Only four databases can be compared at a time, so ${ONE_URL} was not opened.`);
});

test('the terms and the tags of a comparison are those of all its databases', async () => {
  const tagged = (dbId, tag) => database(dbId, { 'x.rbf': { hash: 'x', size: 1, tags: [0] } }, { tag_dictionary: { [tag]: 0 } });
  app = await openApp('/', { routes: { [OLD_URL]: { body: tagged('one', 'arcade') }, [NEW_URL]: { body: tagged('two', 'essential') } } });
  await app.fetch(OLD_URL);
  await app.fetch(NEW_URL);
  await app.compare();

  assert.deepEqual(app.view.tagGroups.map(({ dbId, tags }) => [dbId, tags.map(({ name }) => name)]), [['one', ['arcade']], ['two', ['essential']]]);
  assert.equal(app.view.hasEssentialHint, true);
  // Rows are found by name, path and tag, as in any other view.
  assert.equal(app.find('x.rbf').length, 1);
  assert.equal(app.find('arcade').length, 1);
});

test('three and four databases are compared the same way, one opened after another or from their link', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.fetch(NEW_URL);
  await app.compare();
  await app.press('showComparedDifferences', false);
  await app.press('compareLoaded');
  // The dialog has the compared ones, whose link the page keeps, and a place for one more.
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  assert.equal(app.compareDialog.status, 'Ready to compare, or add another.');
  assert.equal(app.hash, `#db=${OLD_URL}&db=${NEW_URL}&compare=all`);
  // Closing it leaves them compared, in the link too.
  await app.press('closeCompareDialog');
  assert.equal(app.hash, `#db=${OLD_URL}&db=${NEW_URL}&compare=all`);
  await app.press('compareLoaded');
  await app.compareDialog.addUrl(OTHER_URL);
  assert.deepEqual(app.compareDialog.places, ['A alpha (first)', 'B alpha (second)', 'C other', 'another']);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B alpha (second)', 'C other']);
  // What it showed of them, it shows of them all.
  assert.equal(app.state.compare, 'all');
  await app.press('showComparedDifferences', true);
  assert.deepEqual(app.view.compared.files, ['cores', 'A gone.rbf', 'games', 'BC hacks', 'BC new.rom', '≠ changed.rom']);

  // A comparison with room left still asks, and offers no Combine.
  await app.fetch(ONE_URL);
  assert.equal(app.prompt.canCombine, false);
  await app.compare();
  assert.deepEqual(app.view.compared.files, ['cores', 'A gone.rbf', 'ABC games', 'BC hacks', 'BC new.rom', 'ABC changed.rom']);
  const hash = `#db=${OLD_URL}&db=${NEW_URL}&db=${OTHER_URL}&db=${ONE_URL}&compare`;
  assert.equal(app.hash, hash);

  await app.reload();
  assert.equal(app.hash, hash);
  assert.equal(app.view.heading, '4 compared databases');
  await app.press('removeCompared', 0);
  assert.equal(app.view.heading, '3 compared databases');
  assert.deepEqual(app.view.cards, ['A alpha', 'B other', 'C one']);

  // A list fills the free places at once, with the ones that are not there; a loaded one joins again
  // by its URL.
  await app.press('removeCompared', 2);
  await app.press('removeCompared', 1);
  await app.press('compareLoaded');
  await app.compareDialog.addUrl(LIST_URL);
  assert.deepEqual(app.compareDialog.places, ['A alpha (first)', 'B alpha (second)', 'C other', 'another']);
  await app.compareDialog.addUrl(OTHER_URL);
  const four = ['A alpha (first)', 'B alpha (second)', 'C other (third)', 'D other (fourth)'];
  assert.deepEqual(app.compareDialog.places, four);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, four);
});
