import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { selectInspectionKeyBase } from '../../../src/model/selectors.js';
import { countLoadedFiles, selectInspectionKey } from '../../../src/model/views.js';
import { droppedEntries, file, openApp } from '../support/app.js';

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

const ROUTES = {
  [OLD_URL]: { body: OLD },
  [NEW_URL]: { body: NEW },
  [OTHER_URL]: { body: OTHER },
  [LIST_URL]: {
    contentType: 'text/plain',
    body: `[mister]\nfilter=arcade\n\n[alpha]\ndb_url=${OLD_URL}\nfilter=!beta\n\n[other]\ndb_url=${OTHER_URL}\n`,
  },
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
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)']);
  assert.equal(app.compareDialog.status, 'Ready to compare.');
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
  assert.equal(app.compareDialog.status, 'Choose two databases.');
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

test('the databases to compare can come from files, a list or the catalog', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  await app.compareDialog.addFiles(file('new.json', NEW));
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)']);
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
  await app.compareDialog.addUrl(LIST_URL);
  assert.equal(app.compareDialog.source, LIST_URL);
  assert.equal(app.compareDialog.url, '');
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
  assert.deepEqual(app.compareDialog.names, ['alpha', 'other']);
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
  app = await openApp('/#compare', { routes: { ...ROUTES, [LIST_URL]: { contentType: 'text/plain', body: `${ROUTES[LIST_URL].body}\n[third]\ndb_url=${NEW_URL}\n` } } });
  await app.compareDialog.addUrl(LIST_URL);
  assert.equal(app.compareDialog.source, LIST_URL);
  assert.equal(app.compareDialog.names.length, 3);
  await app.press('showCompareCatalog');
  assert.equal(app.compareDialog.source, null);
  // The list's databases have joined the catalog.
  assert.deepEqual(app.compareDialog.names, ['example.com / compare / old.json (alpha)', 'example.com / compare / other.json (other)', 'example.com / compare / new.json (third)']);
  await app.compareDialog.addUrl(LIST_URL);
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
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)']);
  assert.deepEqual(app.compareDialog.chosen, [opened, everyone]);
  // One with an approximate db_id has its own once it is read, in the same place of the list.
  await app.compareDialog.click('Another one');
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+ other']);
  assert.deepEqual(app.compareDialog.names, [opened, everyone, 'Another one (other)']);
  assert.deepEqual(app.compareDialog.chosen, [opened, 'Another one (other)']);
  await app.compareDialog.click(everyone);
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
  await app.compareDialog.addUrl(LIST_URL);
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+ other']);
  assert.equal(app.compareDialog.source, null);
  assert.equal(app.compareDialog.url, '');
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
  assert.equal(app.hash, `#db=${OLD_URL}&db=${OTHER_URL}&compare`);

  // Into an empty dialog go both, in the list's order.
  await app.openLink('#compare');
  await app.compareDialog.addUrl(LIST_URL);
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+ other']);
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
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)']);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  // A folder with more databases than places lists them, under its [mister] filter.
  await app.openLink('#compare');
  await app.compareDialog.drop(
    droppedEntries({ 'sd/old.json': OLD, 'sd/deep/new.json': NEW, 'sd/other.json': OTHER, 'sd/readme.md': 'text' }),
  );
  assert.equal(app.compareDialog.source, 'sd');
  assert.deepEqual(app.compareDialog.names, ['alpha (sd/deep/new.json)', 'alpha (sd/old.json)', 'other (sd/other.json)']);
  await app.compareDialog.click('old.json');
  await app.compareDialog.click('new.json');
  assert.deepEqual(app.compareDialog.chosen, ['alpha (sd/deep/new.json)', 'alpha (sd/old.json)']);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  // The databases of a list among them join the catalog.
  await app.openLink('#compare');
  await app.compareDialog.drop(droppedEntries({ 'sd/downloader.ini': ROUTES[LIST_URL].body, 'sd/new.json': NEW }));
  assert.equal(app.compareDialog.names.length, 3);
  await app.press('showCompareCatalog');
  assert.deepEqual(app.catalog.options.map(({ dbUrl }) => dbUrl).filter((url) => url.startsWith('https:')), [OLD_URL, OTHER_URL]);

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

test('choosing one more database than can be compared replaces the last one, which is back if the new one fails', async () => {
  const missing = Promise.withResolvers();
  const list = { contentType: 'text/plain', body: `[missing]\ndb_url=${MISSING_URL}\n` };
  app = await openApp('/', { routes: { ...ROUTES, [MISSING_URL]: missing.promise, [LIST_URL]: list } });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  await app.compareDialog.addUrl(NEW_URL);
  await app.compareDialog.addUrl(MISSING_URL);
  assert.deepEqual(app.compareDialog.places, ['− alpha', `+ ${MISSING_URL} …`]);
  assert.equal(app.compareDialog.status, 'Reading 1 database…');
  assert.equal(app.compareDialog.canCompare, false);
  missing.resolve(ROUTES[MISSING_URL]);
  await app.settle();
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)']);
  assert.match(app.compareDialog.error, /404/);
  assert.equal(app.compareDialog.canCompare, true);
  // Also when it is the only one of a list.
  await app.compareDialog.addUrl(LIST_URL);
  assert.match(app.compareDialog.error, /404/);
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)']);
  // What went wrong is over once a place changes.
  await app.compareDialog.remove(1);
  assert.equal(app.compareDialog.error, '');
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+']);
  await app.compareDialog.addUrl(NEW_URL);

  await app.compareDialog.addUrl(OTHER_URL);
  assert.deepEqual(app.compareDialog.places, ['− alpha', '+ other']);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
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
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)']);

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
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)']);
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
  assert.deepEqual(app.compareDialog.places, ['− alpha (first)', '+ alpha (second)']);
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

test('two uploaded databases are compared from the Upload card, in the order they were added', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.addFiles(file('old.json', OLD));
  assert.equal(app.uploads.compare, undefined);
  await app.addFiles(file('new.json', NEW));
  assert.equal(app.uploads.compare, 'Compare the two databases');
  await app.press('compareUploads');

  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.deepEqual(app.uploads.rows, []);

  await app.addFiles(file('one.json', OLD), file('two.json', NEW), file('three.json', OTHER));
  assert.equal(app.uploads.compare, undefined);
  assert.equal(app.uploads.open, 'Open 3 databases…');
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
  app = await openApp(`/#db=${OLD_URL}&db=${NEW_URL}&db=${OTHER_URL}&compare`, { routes: ROUTES });
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.errorMessage, `Only 2 databases can be compared at a time, so ${OTHER_URL} was not opened.`);
  assert.ok(!app.browser.requests.some(({ url }) => url === OTHER_URL));
  assert.equal(app.hash, COMPARED);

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
  await openComparison();
  await app.fetch(OTHER_URL);
  assert.equal(app.prompt.kind, 'loadMode');
  assert.equal(app.prompt.canCombine, false);
  assert.equal(app.prompt.canCompare, false);
  await app.cancelLoad();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  // Compare, on it, has no place for another.
  await app.press('compareLoaded');
  assert.equal(app.compareDialog, null);
  assert.equal(app.hash, COMPARED);
  await app.fetch(OTHER_URL);
  await app.loadAlone();
  assert.equal(app.view.heading, 'other');
  assert.equal(app.view.comparison, null);
});

test('of two databases added to the loaded one at once, to compare them, the one that arrives after the comparison filled up stays out, and says so', async () => {
  const [next, other] = [Promise.withResolvers(), Promise.withResolvers()];
  const thirdUrl = 'https://example.com/compare/third.json';
  app = await openApp('/', {
    routes: { ...ROUTES, ...CATALOG_ROUTES, [thirdUrl]: { body: database('third', OLD_FILES) }, [NEW_URL]: next.promise, [OTHER_URL]: other.promise },
  });
  await app.fetch(thirdUrl);
  for (const [title, url] of [['Alpha for everyone', NEW_URL], ['Another one', OTHER_URL]]) {
    const catalog = app.openCatalog();
    catalog.click(catalog.names.find((name) => name.includes(title)));
    await catalog.open();
    await app.compare();
    assert.equal(app.state.addingMessage, `Fetching ${url}...`);
  }

  other.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.deepEqual(app.view.cards, ['− third', '+ other']);
  assert.equal(app.errorMessage, '');
  next.resolve(ROUTES[NEW_URL]);
  await app.settle();
  assert.deepEqual(app.view.cards, ['− third', '+ other']);
  assert.equal(app.errorMessage, `Only 2 databases can be compared at a time, so ${NEW_URL} was not opened.`);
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

// The page compares two databases for now; the model takes up to four.
test('three and four databases are compared the same way, one opened after another or from their link', async () => {
  const THIRD_URL = 'https://example.com/compare/third.json';
  const routes = { ...ROUTES, [THIRD_URL]: { body: database('third', { 'cores/kept.rbf': { hash: 'k', size: 1, tags: ['arcade'] } }) } };
  app = await openApp('/', { routes, maxCompared: 4 });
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
  await app.fetch(THIRD_URL);
  assert.equal(app.prompt.canCombine, false);
  await app.compare();
  assert.deepEqual(app.view.compared.files, ['cores', 'A gone.rbf', 'ABC games', 'BC hacks', 'BC new.rom', 'ABC changed.rom']);
  const hash = `#db=${OLD_URL}&db=${NEW_URL}&db=${OTHER_URL}&db=${THIRD_URL}&compare`;
  assert.equal(app.hash, hash);

  await app.reload();
  assert.equal(app.hash, hash);
  assert.equal(app.view.heading, '4 compared databases');
  await app.press('removeCompared', 0);
  assert.equal(app.view.heading, '3 compared databases');
  assert.deepEqual(app.view.cards, ['A alpha', 'B other', 'C third']);

  // A list fills the free places at once, with the ones that are not there; a loaded one joins again
  // by its URL.
  await app.press('removeCompared', 2);
  await app.press('removeCompared', 1);
  await app.press('compareLoaded');
  await app.compareDialog.addUrl(LIST_URL);
  assert.deepEqual(app.compareDialog.places, ['A alpha (first)', 'B alpha (second)', 'C other', 'another']);
  await app.compareDialog.addUrl(OTHER_URL);
  assert.deepEqual(app.compareDialog.places, ['A alpha (first)', 'B alpha (second)', 'C other (third)', 'D other (fourth)']);
  assert.equal(app.compareDialog.status, 'Ready to compare.');
  // Full, one more takes the last place; the others stay.
  await app.compareDialog.addUrl(THIRD_URL);
  assert.deepEqual(app.compareDialog.places, ['A alpha (first)', 'B alpha (second)', 'C other', 'D third']);
  await app.compareDialog.compare();
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B alpha (second)', 'C other', 'D third']);
});
