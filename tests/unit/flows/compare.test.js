import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { selectComparisonKeyBase } from '../../../src/model/selectors.js';
import { countLoadedFiles, selectComparisonKey } from '../../../src/model/views.js';
import { FILTER_INPUT_DEBOUNCE_MS } from '../../../src/lib/utils.js';
import { droppedEntries, file, openApp } from '../support/app.js';

// Compare: choosing its databases, and what it shows of them. What it shares with the inspector, and how the
// page goes from one to the other, is in tools.test.js.

const OLD_URL = 'https://example.com/compare/old.json';
const NEW_URL = 'https://example.com/compare/new.json';
const OTHER_URL = 'https://example.com/compare/other.json';
const LIST_URL = 'https://example.com/compare/downloader.ini';
const MISSING_URL = 'https://example.com/compare/missing.json';
const GONE_URL = 'https://example.com/compare/gone.json';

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
  [GONE_URL]: { status: 404, contentType: 'text/plain', body: 'gone' },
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
// The links of the two versions, compared and still being chosen.
const COMPARED = `#db=${OLD_URL}&db=${NEW_URL}&compare`;
const CHOSEN = `${COMPARED}=choose`;

let app;
afterEach(() => app?.close());

// Compares databases chosen by their URLs.
async function openComparison(...urls) {
  app = await openApp('/#compare', { routes: ROUTES });
  for (const url of urls.length ? urls : [OLD_URL, NEW_URL]) {
    await app.chooser.addUrl(url);
  }
  await app.chooser.compare();
}

// Clear, in Compare, and its question.
async function clearCompared() {
  await app.clearDatabases();
  await app.answer('clearDatabases', true);
}

test('databases chosen in Compare are compared: the page shows what differs, and Back returns to the choice', async () => {
  app = await openApp('/#compare', { routes: ROUTES });
  assert.deepEqual(app.chooser.places, ['−', '+']);
  assert.equal(app.chooser.status, 'Choose two to four databases.');
  await app.chooser.addUrl(OLD_URL);
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  assert.equal(app.chooser.status, 'Choose one more database.');
  assert.equal(app.chooser.canCompare, false);
  await app.press('compare.compareChosen');
  assert.equal(app.view.comparison, null);

  await app.chooser.addUrl(NEW_URL);
  assert.deepEqual(app.chooser.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  assert.equal(app.chooser.status, 'Ready to compare, or add another.');
  assert.equal(app.historyLength, 1);
  await app.chooser.compare();

  // Two versions of a database share its db_id, which combining them would ask about.
  assert.equal(app.prompt, null);
  assert.equal(app.chooser, null);
  assert.equal(app.errorMessage, '');
  assert.equal(app.view.heading, '2 compared databases');
  assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.view.combined, null);
  assert.deepEqual(app.view.collisions, []);
  assert.equal(app.hash, COMPARED);
  assert.equal(app.historyLength, 2);

  // They are here already, so nothing is read again.
  const requested = app.browser.requests.length;
  await app.back();
  assert.equal(app.view.comparison, null);
  assert.deepEqual(app.chooser.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  await app.forward();
  assert.equal(app.chooser, null);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, COMPARED);
  assert.equal(app.browser.requests.length, requested);
});

test('the page keeps its choice in the link, to share it or load it again', async () => {
  app = await openApp('/#compare', { routes: ROUTES });
  const reloaded = async (hash, places) => {
    assert.equal(app.hash, hash);
    await app.reload();
    assert.deepEqual(app.chooser.places, places);
    assert.equal(app.errorMessage, '');
    assert.equal(app.hash, hash);
  };
  await reloaded('#compare', ['−', '+']);
  await app.chooser.addUrl(OLD_URL);
  await reloaded(`#db=${OLD_URL}&compare`, ['− alpha', '+']);
  await app.chooser.addUrl(NEW_URL);
  await reloaded(CHOSEN, ['− alpha (first)', '+ alpha (second)', 'another']);
  // Compared from there, they show what differs, as any others do.
  await app.chooser.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, COMPARED);
  await app.back();
  await app.chooser.remove(0);
  await reloaded(`#db=${NEW_URL}&compare`, ['− alpha', '+']);

  // A link typed over a comparison starts another choice.
  await app.openLink(COMPARED);
  assert.equal(app.view.heading, '2 compared databases');
  await app.openLink('#compare');
  assert.equal(app.view.heading, null);
  assert.deepEqual(app.chooser.places, ['−', '+']);
});

test('a link can bring the FILTER to compare with', async () => {
  app = await openApp(`/#db=${OLD_URL}&compare&filter=console`, { routes: ROUTES });
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  await app.chooser.addUrl(NEW_URL);
  assert.equal(app.hash, `${CHOSEN}&filter=console`);
  await app.chooser.compare();
  assert.equal(app.compareFilter, 'console');
  assert.deepEqual(app.view.compared.files, ['games', '+ hacks', '+ new.rom', '≠ changed.rom']);
  assert.equal(app.hash, `${COMPARED}&filter=console`);

  // Another FILTER for the databases that are here is a link of its own, to go back from, and nothing is
  // read for it.
  const requested = app.browser.requests.length;
  await app.openLink(`${COMPARED}&filter=arcade`);
  assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf']);
  await app.back();
  assert.equal(app.compareFilter, 'console');
  assert.equal(app.browser.requests.length, requested);

  // Without a database, the same.
  await app.openLink('#compare&filter=arcade');
  await app.chooser.addUrl(OLD_URL);
  await app.chooser.addUrl(NEW_URL);
  await app.chooser.compare();
  assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf']);
  assert.equal(app.hash, `${COMPARED}&filter=arcade`);
});

test('a link whose database cannot be opened says why, and stays, to try it again', async () => {
  const routes = { ...ROUTES };
  app = await openApp(`/#db=${MISSING_URL}&compare`, { routes });
  assert.deepEqual(app.chooser.places, ['−', '+']);
  assert.match(app.chooser.error, /404/);
  assert.equal(app.hash, `#db=${MISSING_URL}&compare`);
  routes[MISSING_URL] = { body: OTHER };
  await app.reload();
  assert.deepEqual(app.chooser.places, ['− other', '+']);

  // The next one that is read takes its place in the link.
  routes[MISSING_URL] = ROUTES[MISSING_URL];
  await app.reload();
  await app.chooser.addUrl(OLD_URL);
  assert.equal(app.hash, `#db=${OLD_URL}&compare`);
});

test('the databases to compare can come from files, a list or the catalog', async () => {
  app = await openApp(`/#db=${OLD_URL}&compare`, { routes: ROUTES });
  await app.chooser.addFiles(file('new.json', NEW));
  assert.deepEqual(app.chooser.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  // Uploads cannot be shared, so the links name the other database alone. They are here, though, so Back
  // and Forward go between the choice and the comparison with them.
  assert.equal(app.hash, `#db=${OLD_URL}&compare=choose`);
  await app.chooser.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, `#db=${OLD_URL}&compare`);
  await app.back();
  assert.deepEqual(app.chooser.sources, [OLD_URL, 'new.json']);
  await app.forward();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  // A list with more databases than free places is shown in place of the catalog, to choose from it.
  await app.openLink(`#db=${NEW_URL}&compare`);
  await app.chooser.addUrl(LONG_LIST_URL);
  assert.equal(app.chooser.source, LONG_LIST_URL);
  assert.equal(app.chooser.url, '');
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  assert.deepEqual(app.chooser.names, ['alpha', 'other', 'one', 'two', 'three']);
  assert.deepEqual(app.chooser.chosen, []);
  await app.chooser.click('alpha');
  assert.deepEqual(app.chooser.chosen, ['alpha']);
  await app.chooser.compare();
  assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
  assert.equal(app.hash, `#db=${NEW_URL}&db=${OLD_URL}&compare`);

  // The catalog has every database opened so far, each version of one too. The one left when the other is
  // removed waits in the chooser.
  await app.press('compare.remove', 1);
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  assert.equal(app.hash, `#db=${NEW_URL}&compare`);
  await app.press('compare.showCatalog');
  assert.deepEqual(app.chooser.names.filter((name) => name.includes('(alpha)')).sort(), [
    'Uploaded: new.json (alpha)',
    'example.com / compare / new.json (alpha)',
    'example.com / compare / old.json (alpha)',
  ]);
  assert.deepEqual(app.chooser.chosen, ['example.com / compare / new.json (alpha)']);
  await app.chooser.click('other');
  await app.chooser.compare();
  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
});

test('the list the chooser shows gives way to the catalog, and its filters wait for Combine', async () => {
  app = await openApp('/#compare', { routes: ROUTES });
  await app.chooser.addUrl(LONG_LIST_URL);
  assert.equal(app.chooser.source, LONG_LIST_URL);
  assert.equal(app.chooser.names.length, 5);
  // Its search is for the list it shows.
  await app.press('compare.setSearch', ' Other ');
  assert.deepEqual(app.chooser.names, ['other']);
  await app.press('compare.showCatalog');
  assert.equal(app.chooser.source, null);
  // The list's databases have joined the catalog.
  assert.deepEqual(
    app.chooser.names,
    ['old.json (alpha)', 'other.json (other)', 'one.json (one)', 'two.json (two)', 'three.json (three)'].map((name) => `example.com / compare / ${name}`),
  );
  await app.press('compare.setSearch', 'three');
  assert.equal(app.chooser.names.length, 1);
  await app.chooser.addUrl(LONG_LIST_URL);
  assert.equal(app.chooser.names.length, 5);
  await app.chooser.click('alpha');
  await app.chooser.click('other');
  await app.chooser.compare();
  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
  // They would hide some of what differs. [mister]'s is not the user's to choose here, as in the list's picker.
  assert.equal(app.compareFilter, '');
  await app.press('combineCompared');
  assert.equal(app.ownFilter('alpha'), '!beta');
  assert.equal(app.ownFilter('other'), 'arcade');

  // So do those of a list among files.
  await app.switchTo('compare');
  await clearCompared();
  await app.chooser.addFiles(file('downloader.ini', LONG_LIST), file('new.json', NEW));
  await app.chooser.click('one');
  await app.chooser.click('two');
  await app.chooser.compare();
  await app.press('combineCompared');
  await app.answer('loadMode', 'replace');
  assert.deepEqual(app.view.cards, ['one', 'two']);
  assert.equal(app.ownFilter('one'), 'arcade');
});

test('the catalog of the chooser has the versions of a database: its own, and those opened from other URLs', async () => {
  app = await openApp('/#compare', { routes: { ...ROUTES, ...CATALOG_ROUTES } });
  const everyone = 'Alpha for everyone (alpha)';
  assert.deepEqual(app.chooser.names, [everyone, 'Another one (MultiDatabases/compare)']);

  // In the page's catalog, the one opened from another URL takes its place.
  await app.chooser.addUrl(OLD_URL);
  assert.deepEqual(app.catalog.options.map(({ dbUrl }) => dbUrl), [OLD_URL, OTHER_URL]);
  const opened = 'example.com / compare / old.json (alpha)';
  assert.deepEqual(app.chooser.names, [opened, everyone, 'Another one (MultiDatabases/compare)']);
  assert.deepEqual(app.chooser.chosen, [opened]);
  await app.chooser.click(everyone);
  assert.deepEqual(app.chooser.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  assert.deepEqual(app.chooser.chosen, [opened, everyone]);
  // One with an approximate db_id has its own once it is read, in the same place of the list.
  await app.chooser.click('Another one');
  assert.deepEqual(app.chooser.places, ['A alpha (first)', 'B alpha (second)', 'C other', 'another']);
  assert.deepEqual(app.chooser.names, [opened, everyone, 'Another one (other)']);
  assert.deepEqual(app.chooser.chosen, [opened, everyone, 'Another one (other)']);
  // Its checkbox takes it out again.
  await app.chooser.click('Another one');
  assert.deepEqual(app.chooser.chosen, [opened, everyone]);
  await app.chooser.compare();
  assert.equal(app.hash, COMPARED);

  // Uploads are there by the name of their file, and can be chosen again.
  await app.openLink('#compare');
  await app.chooser.addFiles(file('mine.json', OLD));
  const [uploaded] = app.chooser.names;
  assert.equal(uploaded, 'Uploaded: mine.json (alpha)');
  assert.deepEqual(app.chooser.chosen, [uploaded]);
  assert.deepEqual(app.chooser.sources, ['mine.json']);
  await app.chooser.click(uploaded);
  assert.deepEqual(app.chooser.places, ['−', '+']);
  await app.chooser.click(uploaded);
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  assert.deepEqual(app.chooser.sources, ['mine.json']);
});

test('a list with as many databases as free places fills them, without the ones that are there already', async () => {
  app = await openApp(`/#db=${OLD_URL}&compare`, { routes: ROUTES });
  await app.chooser.addUrl(FOUR_LIST_URL);
  const four = ['A alpha', 'B other', 'C one', 'D two'];
  assert.deepEqual(app.chooser.places, four);
  assert.equal(app.chooser.source, null);
  assert.equal(app.chooser.url, '');
  await app.chooser.compare();
  assert.deepEqual(app.view.cards, four);
  assert.equal(app.hash, `#db=${OLD_URL}&db=${OTHER_URL}&db=${ONE_URL}&db=${TWO_URL}&compare`);

  // With none chosen go all of them, in the list's order.
  await app.openLink('#compare');
  await app.chooser.addUrl(FOUR_LIST_URL);
  assert.deepEqual(app.chooser.places, four);

  // A list with fewer leaves places free.
  await app.openLink('#compare');
  await app.chooser.addUrl(LIST_URL);
  assert.deepEqual(app.chooser.places, ['− alpha', '+ other', 'another']);

  // A link can name one, as if it were opened there.
  await app.openLink(`#db=${LIST_URL}&compare`);
  assert.deepEqual(app.chooser.places, ['− alpha', '+ other', 'another']);
  await app.chooser.compare();
  await app.press('combineCompared');
  assert.equal(app.ownFilter('other'), 'arcade');

  // One with more offers them all to choose from, and none joins by itself.
  await app.openLink('#compare');
  await app.chooser.addUrl(NEW_URL);
  await app.chooser.addUrl(FOUR_LIST_URL);
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  assert.equal(app.chooser.source, FOUR_LIST_URL);
  assert.equal(app.chooser.entries.length, 4);
});

test('a list opened while one of its databases is being read does not bring that one twice', async () => {
  const other = Promise.withResolvers();
  app = await openApp('/#compare', { routes: { ...ROUTES, [OTHER_URL]: other.promise } });
  await app.chooser.addUrl(OTHER_URL);
  await app.chooser.addUrl(FOUR_LIST_URL);
  assert.deepEqual(app.chooser.sources, [OTHER_URL, OLD_URL, ONE_URL, TWO_URL]);
  other.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.deepEqual(app.chooser.places, ['A other', 'B alpha', 'C one', 'D two']);
});

test('a list that leads to itself says so, and one that leads to a database opens it', async () => {
  const LOOP_URL = 'https://example.com/compare/loop.ini';
  const NEXT_URL = 'https://example.com/compare/next.ini';
  const list = (dbId, url) => ({ contentType: 'text/plain', body: `[${dbId}]\ndb_url=${url}\n` });
  app = await openApp('/#compare', { routes: { ...ROUTES, [LOOP_URL]: list('loop', LOOP_URL), [NEXT_URL]: list('alpha', OLD_URL) } });
  await app.chooser.addUrl(LOOP_URL);
  assert.equal(app.chooser.error, `Detected a loop while following linked databases from ${LOOP_URL}.`);
  assert.deepEqual(app.chooser.places, ['−', '+']);
  await app.chooser.addUrl(NEXT_URL);
  assert.equal(app.chooser.error, '');
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
});

test('when several databases of a list cannot be read, the chooser says so of each', async () => {
  const body = `[one]\ndb_url=${MISSING_URL}\n\n[two]\ndb_url=${GONE_URL}\n`;
  app = await openApp('/#compare', { routes: { ...ROUTES, [LIST_URL]: { contentType: 'text/plain', body } } });
  await app.chooser.addUrl(LIST_URL);
  assert.deepEqual(app.chooser.places, ['−', '+']);
  for (const url of [MISSING_URL, GONE_URL]) {
    assert.equal(app.chooser.error.split(url).length, 2, app.chooser.error);
  }
});

test('files and folders offer the databases found in them, and a file that is not one says why', async () => {
  app = await openApp('/#compare', { routes: ROUTES });
  await app.chooser.addFiles(file('old.json', OLD), file('new.json', NEW));
  assert.deepEqual(app.chooser.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  assert.equal(app.hash, '#compare=choose');
  await app.chooser.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, '#compare');

  // They have no link of their own, so Clear is what starts another choice. In the order they were given.
  await clearCompared();
  assert.deepEqual(app.chooser.places, ['−', '+']);
  await app.chooser.addFiles(file('old.json', OLD), file('other.json', OTHER), file('copy.json', OLD), file('new.json', NEW));
  assert.deepEqual(app.chooser.places, ['A alpha (first)', 'B other', 'C alpha (third)', 'another']);

  // They joined the catalog by the names of their files. Those of a list fill the places too, whether or
  // not it comes in a file, and join it as well.
  await clearCompared();
  assert.ok(app.chooser.names.includes('Uploaded: other.json (other)'), app.chooser.names.join(', '));
  await app.chooser.addFiles(file('downloader.ini', LIST));
  assert.deepEqual(app.chooser.places, ['− alpha', '+ other', 'another']);
  assert.deepEqual(app.catalog.options.map(({ dbUrl }) => dbUrl).filter((url) => url.startsWith('https:')), [OLD_URL, OTHER_URL]);

  // A folder with more databases than places lists them, under its [mister] filter.
  await clearCompared();
  await app.chooser.drop(
    droppedEntries({ 'sd/old.json': OLD, 'sd/deep/new.json': NEW, 'sd/other.json': OTHER, 'sd/one.json': ONE, 'sd/two.json': TWO, 'sd/readme.md': 'text' }),
  );
  assert.equal(app.chooser.source, 'sd');
  assert.deepEqual(app.chooser.names, ['alpha (sd/deep/new.json)', 'alpha (sd/old.json)', 'one (sd/one.json)', 'other (sd/other.json)', 'two (sd/two.json)']);
  await app.chooser.click('old.json');
  await app.chooser.click('new.json');
  assert.deepEqual(app.chooser.chosen, ['alpha (sd/deep/new.json)', 'alpha (sd/old.json)']);
  await app.chooser.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  // The databases of a list among them join the catalog.
  await clearCompared();
  await app.chooser.drop(droppedEntries({ 'sd/downloader.ini': LONG_LIST, 'sd/new.json': NEW }));
  assert.equal(app.chooser.names.length, 6);
  await app.press('compare.showCatalog');
  assert.deepEqual(
    app.catalog.options.map(({ dbUrl }) => dbUrl).filter((url) => url.startsWith('https:')),
    [OLD_URL, OTHER_URL, ONE_URL, TWO_URL, THREE_URL],
  );

  await clearCompared();
  await app.chooser.addFiles(file('notes.json', 'not a database'));
  assert.match(app.chooser.error, /^Could not parse JSON inside notes\.json/);
  assert.deepEqual(app.chooser.places, ['−', '+']);
  await app.chooser.drop(droppedEntries({ 'empty/readme.md': 'text' }));
  assert.equal(app.chooser.error, 'No databases found in empty.');
  await app.chooser.addFiles(file('one.txt', 'one'), file('two.txt', 'two'));
  assert.equal(app.chooser.error, 'No databases found in 2 items.');
  await app.chooser.addFiles();
  assert.deepEqual(app.chooser.places, ['−', '+']);
});

test('a database that cannot be read leaves its place free, and the others as they were', async () => {
  const missing = Promise.withResolvers();
  const list = { contentType: 'text/plain', body: `[missing]\ndb_url=${MISSING_URL}\n` };
  app = await openApp(`/#db=${OLD_URL}&compare`, { routes: { ...ROUTES, [MISSING_URL]: missing.promise, [LIST_URL]: list } });
  await app.chooser.addUrl(NEW_URL);
  const two = ['− alpha (first)', '+ alpha (second)', 'another'];
  await app.chooser.addUrl(MISSING_URL);
  assert.deepEqual(app.chooser.places, ['A alpha (first)', 'B alpha (second)', `C ${MISSING_URL} …`, 'another']);
  assert.equal(app.chooser.status, 'Reading 1 database…');
  assert.equal(app.chooser.canCompare, false);
  missing.resolve(ROUTES[MISSING_URL]);
  await app.settle();
  assert.deepEqual(app.chooser.places, two);
  assert.match(app.chooser.error, /^https:\/\/example\.com\/compare\/missing\.json: .*404/);
  assert.equal(app.chooser.canCompare, true);
  // Its URL stays in the box, and out of the link.
  assert.equal(app.chooser.url, MISSING_URL);
  assert.equal(app.hash, CHOSEN);
  // Also when it is the only one of a list.
  await app.chooser.addUrl(LIST_URL);
  assert.match(app.chooser.error, /404/);
  assert.deepEqual(app.chooser.places, two);
  // What went wrong is over once a place changes.
  await app.chooser.remove(1);
  assert.equal(app.chooser.error, '');
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
});

test('the link names a database that is being read, until it cannot be', async () => {
  const missing = Promise.withResolvers();
  app = await openApp('/#compare', { routes: { ...ROUTES, [MISSING_URL]: missing.promise } });
  await app.chooser.addUrl(MISSING_URL);
  await app.chooser.addUrl(OLD_URL);
  assert.equal(app.hash, `#db=${MISSING_URL}&db=${OLD_URL}&compare=choose`);
  missing.resolve(ROUTES[MISSING_URL]);
  await app.settle();
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  assert.equal(app.hash, `#db=${OLD_URL}&compare`);
});

test('once every place is taken, no more databases go into the chooser until one is removed', async () => {
  const two = Promise.withResolvers();
  app = await openApp(`/#db=${OLD_URL}&compare`, { routes: { ...ROUTES, [TWO_URL]: two.promise } });
  await app.chooser.addUrl(NEW_URL);
  await app.chooser.addUrl(ONE_URL);
  assert.equal(app.chooser.full, false);
  // One being read has its place already.
  await app.chooser.addUrl(TWO_URL);
  assert.equal(app.chooser.full, true);
  const places = ['A alpha (first)', 'B alpha (second)', 'C one'];
  const requested = app.browser.requests.length;
  const ways = [
    () => app.chooser.addFiles(file('other.json', OTHER)),
    () => app.chooser.drop(droppedEntries({ 'sd/other.json': OTHER })),
    () => app.chooser.addUrl(OTHER_URL),
  ];
  for (const add of ways) {
    await add();
    assert.equal(app.chooser.error, 'Four is the most: remove one to add another.');
    assert.deepEqual(app.chooser.places, [...places, `D ${TWO_URL} …`]);
  }
  assert.equal(app.browser.requests.length, requested);
  // Its URL waits in the box, and the databases there can be compared.
  assert.equal(app.chooser.url, OTHER_URL);
  two.resolve(ROUTES[TWO_URL]);
  await app.settle();
  assert.deepEqual(app.chooser.places, [...places, 'D two']);
  assert.equal(app.chooser.status, 'Ready to compare. Four is the most: remove one to add another.');
  assert.equal(app.chooser.canCompare, true);

  // One that is there can be taken out by its checkbox, which leaves room for another.
  await app.chooser.click('one.json');
  assert.equal(app.chooser.error, '');
  assert.equal(app.chooser.full, false);
  await app.chooser.addUrl(OTHER_URL);
  assert.deepEqual(app.chooser.places, ['A alpha (first)', 'B alpha (second)', 'C two', 'D other']);
  await app.chooser.compare();
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B alpha (second)', 'C two', 'D other']);
});

test('a database removed while it is being read is not compared', async () => {
  const [other, list, missing] = [OTHER_URL, LIST_URL, MISSING_URL].map(() => Promise.withResolvers());
  app = await openApp(`/#db=${OLD_URL}&compare`, {
    routes: { ...ROUTES, [OTHER_URL]: other.promise, [LIST_URL]: list.promise, [MISSING_URL]: missing.promise },
  });
  // Nor the databases of a list, and what went wrong is not said.
  for (const [url, response] of [[LIST_URL, list], [MISSING_URL, missing]]) {
    await app.chooser.addUrl(url);
    await app.chooser.remove(1);
    response.resolve(ROUTES[url]);
    await app.settle();
    assert.deepEqual(app.chooser.places, ['− alpha', '+']);
    assert.equal(app.chooser.source, null);
    assert.equal(app.chooser.error, '');
  }

  await app.chooser.addUrl(OTHER_URL);
  await app.chooser.remove(1);
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  // Its URL can be read again.
  assert.equal(app.chooser.url, OTHER_URL);
  await app.chooser.addUrl(NEW_URL);
  other.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.deepEqual(app.chooser.places, ['− alpha (first)', '+ alpha (second)', 'another']);

  // The ones after it move up. A checked entry is taken out by its checkbox too.
  await app.chooser.remove(0);
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  assert.equal(app.hash, `#db=${NEW_URL}&compare`);
  await app.chooser.click('new.json');
  assert.deepEqual(app.chooser.places, ['−', '+']);
  assert.equal(app.hash, '#compare');
});

test('the URL box is empty once its database is read, unless another was typed meanwhile', async () => {
  const other = Promise.withResolvers();
  app = await openApp('/#compare', { routes: { ...ROUTES, [OTHER_URL]: other.promise } });
  await app.chooser.addUrl(OTHER_URL);
  await app.press('compare.setUrl', NEW_URL);
  other.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.deepEqual(app.chooser.places, ['− other', '+']);
  assert.equal(app.chooser.url, NEW_URL);
  await app.chooser.addUrl(NEW_URL);
  assert.equal(app.chooser.url, '');
});

test('a link opened while the one before it reads its database does not get that one', async () => {
  const old = Promise.withResolvers();
  app = await openApp(`/#db=${OLD_URL}&compare`, { routes: { ...ROUTES, [OLD_URL]: old.promise } });
  assert.deepEqual(app.chooser.places, [`− ${OLD_URL} …`, '+']);
  await app.openLink(`#db=${NEW_URL}&compare`);
  old.resolve(ROUTES[OLD_URL]);
  await app.settle();
  assert.deepEqual(app.chooser.sources, [NEW_URL]);
  assert.equal(app.hash, `#db=${NEW_URL}&compare`);

  // Nor does one that compares the databases that are being read show them half read.
  const other = Promise.withResolvers();
  app.browser.routes[OTHER_URL] = other.promise;
  await app.chooser.addUrl(OTHER_URL);
  await app.openLink(`#db=${NEW_URL}&db=${OTHER_URL}&compare`);
  assert.equal(app.view.comparison, null);
  assert.equal(app.state.compare.loadingMessage, 'Fetching 2 databases...');
  other.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
});

test('Add database opens the chooser over the comparison, which stays as it was when it closes', async () => {
  app = await openApp(`/${COMPARED}`, { routes: { ...ROUTES } });
  const { databases } = app.state.compare;
  const late = Promise.withResolvers();
  for (const close of [() => app.press('compare.closeAdding'), () => app.escape()]) {
    await app.press('compare.openAdding');
    assert.deepEqual(app.chooser.places, ['− alpha (first)', '+ alpha (second)', 'another']);
    // Neither what is chosen in it nor what is still being read changes the page behind it, nor its link.
    await app.press('compare.setSearch', 'one');
    app.browser.routes[OTHER_URL] = late.promise;
    await app.chooser.remove(0);
    await app.chooser.addUrl(ONE_URL);
    await app.chooser.addUrl(OTHER_URL);
    assert.equal(app.state.compare.databases, databases);
    assert.equal(app.hash, COMPARED);
    await close();
    assert.equal(app.chooser, null);
  }
  late.resolve(ROUTES[OTHER_URL]);
  await app.settle();
  assert.equal(app.state.compare.databases, databases);
  assert.equal(app.hash, COMPARED);
  assert.equal(app.historyLength, 1);
  assert.equal(app.errorMessage, '');

  // It opens afresh the next time.
  await app.press('compare.openAdding');
  assert.deepEqual(app.chooser.sources, [OLD_URL, NEW_URL]);
  assert.equal(app.chooser.url, '');
  assert.equal(app.chooser.state.search, '');
});

test('a database chosen again is compared with what its URL holds now', async () => {
  const routes = { ...ROUTES };
  app = await openApp(`/#db=${OLD_URL}&compare`, { routes });
  const cacheModes = () => app.browser.requests.filter(({ url }) => url === OLD_URL).map(({ init }) => init?.cache);
  assert.deepEqual(cacheModes(), [undefined]);
  routes[OLD_URL] = { body: NEW };
  await app.chooser.addUrl(OLD_URL);
  // The browser's cached copy would be the one that is there.
  assert.deepEqual(cacheModes(), [undefined, 'no-cache']);
  assert.deepEqual(app.chooser.places, ['− alpha (first)', '+ alpha (second)', 'another']);
  // Its entry is both of them: its checkbox takes them out one by one.
  assert.equal(app.chooser.chosen.length, 1);
  await app.chooser.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
});

test('a link opens a comparison, which can show everything, and hold databases with the same db_id', async () => {
  app = await openApp(`/#db=${OLD_URL}&db=${NEW_URL}&compare=all&filter=console`, { routes: ROUTES });
  assert.equal(app.view.heading, '2 compared databases');
  assert.deepEqual(app.view.compared.files, ['games', '+ hacks', '+ new.rom', '≠ changed.rom']);
  assert.equal(app.compareFilter, 'console');
  assert.equal(app.historyLength, 1);

  await app.clearCompareFilter();
  assert.deepEqual(app.view.compared.files, EVERYTHING);
  assert.equal(app.hash, `#db=${OLD_URL}&db=${NEW_URL}&compare=all`);
  await app.press('compare.setShow', 'differences');
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, COMPARED);
  await app.press('compare.setShow', 'all');
  assert.equal(app.hash, `#db=${OLD_URL}&db=${NEW_URL}&compare=all`);
  // How much of it shows is not a step to go back to.
  assert.equal(app.historyLength, 1);

  await app.openLink(COMPARED);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  await app.reload();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
});

test('of what is modified, the page can show only the files, or only the folders, and its link says which', async () => {
  // The second version changed a file, and took a tag from a folder that holds one that is the same.
  const version = (hash, tags) =>
    database('alpha', { 'cores/kept.rbf': { hash: 'k', size: 1 }, 'games/changed.rom': { hash, size: 1 } }, { folders: { cores: { tags }, games: {} } });
  const routes = { [OLD_URL]: { body: version('one', ['arcade']) }, [NEW_URL]: { body: version('two', []) } };
  const shown = { modified: ['≠ cores', 'games', '≠ changed.rom'], 'modified-files': ['games', '≠ changed.rom'], 'modified-folders': ['≠ cores'] };
  app = await openApp(`/${COMPARED}=modified-files`, { routes });
  assert.deepEqual(app.view.compared.files, shown['modified-files']);

  for (const [show, rows] of Object.entries(shown)) {
    const { historyLength } = app;
    await app.press('compare.setShow', show);
    assert.deepEqual(app.view.compared.files, rows);
    assert.deepEqual([app.hash, app.historyLength], [`${COMPARED}=${show}`, historyLength]);
    await app.reload();
    assert.deepEqual(app.view.compared.files, rows);
    // The other way around too.
    await app.press('compare.swap');
    assert.deepEqual([app.view.compared.files, app.hash], [rows, `#db=${NEW_URL}&db=${OLD_URL}&compare=${show}`]);
    await app.press('compare.swap');
  }
});

test('of what the databases have in common, the page can show only what is modified, or only what is the same, and its link says which', async () => {
  await openComparison();
  const { historyLength } = app;
  const shown = { modified: ['games', '≠ changed.rom'], same: ['cores', 'kept.rbf'] };
  for (const [show, rows] of Object.entries(shown)) {
    await app.press('compare.setShow', show);
    assert.deepEqual(app.view.compared.files, rows);
    assert.equal(app.hash, `${COMPARED}=${show}`);
    // The counts of the databases stay those of everything.
    assert.equal(app.view.comparison.summary.files.total, 4);
    // It is what the link shows when it is loaded again, or opened from another one.
    await app.reload();
    assert.deepEqual(app.view.compared.files, rows);
    await app.openLink(`${COMPARED}=all`);
    assert.deepEqual(app.view.compared.files, EVERYTHING);
    await app.openLink(`${COMPARED}=${show}`);
    assert.deepEqual(app.view.compared.files, rows);
  }
  assert.ok(app.historyLength > historyLength);

  // What it shows of them, it shows filtered, the other way around, and with another one.
  await app.press('compare.setShow', 'modified');
  await app.typeCompareFilter('arcade');
  assert.deepEqual(app.view.compared.files, []);
  assert.equal(app.hash, `${COMPARED}=modified&filter=arcade`);
  await app.clearCompareFilter();
  await app.press('compare.swap');
  assert.equal(app.hash, `#db=${NEW_URL}&db=${OLD_URL}&compare=modified`);
  await app.press('compare.openAdding');
  await app.chooser.addUrl(ONE_URL);
  await app.chooser.compare();
  // The third one has no file of that name.
  assert.deepEqual(app.view.compared.files, ['AB games', 'AB changed.rom']);
  assert.equal(app.hash, `#db=${NEW_URL}&db=${OLD_URL}&db=${ONE_URL}&compare=modified`);
  await app.press('compare.setShow', 'same');
  assert.deepEqual(app.view.compared.files, ['cores', 'kept.rbf']);

  // Another comparison starts with what differs.
  await clearCompared();
  await app.chooser.addUrl(OLD_URL);
  await app.chooser.addUrl(NEW_URL);
  await app.chooser.compare();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, COMPARED);
});

test('a linked comparison says what it left out, and keeps the only database it could open for another choice', async () => {
  const four = `#${[OLD_URL, NEW_URL, OTHER_URL, ONE_URL].map((url) => `db=${url}`).join('&')}`;
  app = await openApp(`/${four}&db=${TWO_URL}&compare`, { routes: ROUTES });
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B alpha (second)', 'C other', 'D one']);
  assert.equal(app.errorMessage, `Only four databases can be compared at a time, so ${TWO_URL} was not opened.`);
  assert.ok(!app.browser.requests.some(({ url }) => url === TWO_URL));
  assert.equal(app.hash, `${four}&compare`);
  // Those it opened are in the catalog, to be chosen again.
  assert.deepEqual(app.catalog.options.map(({ dbUrl }) => dbUrl).sort(), [NEW_URL, OLD_URL, ONE_URL, OTHER_URL]);
  await app.openLink(`${four}&db=${TWO_URL}&db=${THREE_URL}&compare`);
  assert.equal(app.errorMessage, `Only four databases can be compared at a time, so ${TWO_URL} and ${THREE_URL} were not opened.`);
  // Nor do more go into the chooser.
  await app.openLink(`${four}&db=${TWO_URL}&compare=choose`);
  assert.deepEqual(app.chooser.places, ['A alpha (first)', 'B alpha (second)', 'C other', 'D one']);
  assert.equal(app.errorMessage, `Only four databases can be compared at a time, so ${TWO_URL} was not opened.`);

  await app.openLink(`#db=${MISSING_URL}&db=${NEW_URL}&compare&filter=console`);
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  assert.match(app.errorMessage, /404/);
  assert.equal(app.compareFilter, 'console');
  assert.equal(app.hash, `#db=${NEW_URL}&compare&filter=console`);

  // When none can be opened, the link stays, to try it again.
  await app.openLink(`#db=${MISSING_URL}&db=${GONE_URL}&compare`);
  assert.deepEqual(app.chooser.places, ['−', '+']);
  assert.equal(app.errorMessage.match(/404/g).length, 2);
  assert.equal(app.hash, `#db=${MISSING_URL}&db=${GONE_URL}&compare`);
});

test('a comparison has one FILTER, which the databases are filtered by in place of their defaults', async () => {
  // The first one hides its console files by default; the comparison shows them.
  await openComparison(OTHER_URL, OLD_URL);
  assert.equal(app.compareFilter, '');
  assert.deepEqual(app.view.cards, ['− other', '+ alpha']);
  assert.ok(app.view.compared.files.includes('− new.rom'));
  assert.equal(app.hash, `#db=${OTHER_URL}&db=${OLD_URL}&compare`);

  await app.typeCompareFilter('arcade');
  assert.deepEqual(app.view.compared.files, ['cores', '+ gone.rbf']);
  assert.equal(app.hash, `#db=${OTHER_URL}&db=${OLD_URL}&compare&filter=arcade`);

  // The one left when the other is removed is compared under it with the next.
  await app.press('compare.remove', 0);
  assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  assert.equal(app.hash, `#db=${OLD_URL}&compare&filter=arcade`);
  await app.chooser.addUrl(NEW_URL);
  await app.chooser.compare();
  assert.equal(app.compareFilter, 'arcade');
  assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf']);

  // Typed a moment before, too: the link does not have it yet.
  await app.typeCompareFilter('console', { pause: false });
  await app.press('compare.remove', 1);
  assert.equal(app.hash, `#db=${OLD_URL}&compare&filter=console`);
  await app.chooser.addUrl(NEW_URL);
  await app.chooser.compare();
  assert.deepEqual(app.view.compared.files, ['games', '+ hacks', '+ new.rom', '≠ changed.rom']);
});

test('the FILTER of a comparison waits for the typing to pause', async () => {
  await openComparison();
  const typed = async (value, milliseconds) => {
    await app.typeCompareFilter(value, { pause: false });
    app.browser.clock.advance(milliseconds);
    await app.settle();
  };
  await typed('arc', FILTER_INPUT_DEBOUNCE_MS - 1);
  await typed('arcade', FILTER_INPUT_DEBOUNCE_MS - 1);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.hash, COMPARED);
  app.browser.clock.advance(1);
  await app.settle();
  assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf']);
  assert.equal(app.hash, `${COMPARED}&filter=arcade`);
});

test('the databases can trade places, without a new step in the history', async () => {
  await openComparison();
  const { historyLength } = app;
  await app.press('compare.setShow', 'all');
  await app.press('compare.swap');

  assert.deepEqual(app.view.compared.files, ['cores', '+ gone.rbf', 'kept.rbf', 'games', '− hacks', '− new.rom', '≠ changed.rom']);
  assert.equal(app.hash, `#db=${NEW_URL}&db=${OLD_URL}&compare=all`);
  assert.equal(app.historyLength, historyLength);
});

test('the page gets fresh rows for each view of the databases: what differs, some of it, all of it, or filtered', async () => {
  await openComparison();
  const keys = [selectComparisonKey(app.state)];
  const bases = [selectComparisonKeyBase(app.state)];
  const steps = [
    () => app.press('compare.setShow', 'modified'),
    () => app.press('compare.setShow', 'modified-files'),
    () => app.press('compare.setShow', 'modified-folders'),
    () => app.press('compare.setShow', 'same'),
    () => app.press('compare.setShow', 'all'),
    () => app.typeCompareFilter('arcade'),
    () => app.press('compare.swap'),
  ];
  for (const step of steps) {
    await step();
    keys.push(selectComparisonKey(app.state));
    bases.push(selectComparisonKeyBase(app.state));
  }
  assert.equal(new Set(keys).size, 8);
  // Other databases are something else to look at, which the link's anchor is followed in again; how much
  // of them shows, and their FILTER, are not.
  assert.deepEqual(bases.map((base) => bases.indexOf(base)), [0, 0, 0, 0, 0, 0, 0, 7]);
  await app.back();
  assert.equal(selectComparisonKeyBase(app.state), '');
});

test('the files of compared databases are counted once, whatever their FILTER leaves', async () => {
  await openComparison();
  assert.equal(countLoadedFiles(app.state.compare.databases, { comparing: true }), 4);
  await app.typeCompareFilter('arcade');
  assert.equal(countLoadedFiles(app.state.compare.databases, { comparing: true }), 4);
  assert.equal(app.view.comparison.summary.files.total, 2);
  // As one database, or combined, a comparison of none is nothing.
  assert.equal(countLoadedFiles([], { comparing: true }), 0);
});

test('what a comparison offers does nothing once it is gone', async () => {
  // Back leaves it a moment before the page draws the chooser.
  app = await openApp('/#compare', { routes: ROUTES });
  const { compare } = app.state;
  for (const [action, ...args] of [['openAdding'], ['swap'], ['remove', 0], ['setShow', 'all']]) {
    await app.press(`compare.${action}`, ...args);
    assert.equal(app.state.compare, compare, action);
  }
  assert.equal(app.hash, '#compare');
});

test('a comparison that is full has no place for another', async () => {
  const hash = `#db=${OLD_URL}&db=${NEW_URL}&db=${ONE_URL}&db=${TWO_URL}&compare`;
  app = await openApp(`/${hash}`, { routes: ROUTES });
  assert.equal(app.view.heading, '4 compared databases');
  await app.press('compare.openAdding');
  assert.equal(app.chooser, null);
  assert.equal(app.hash, hash);
});

test('the terms and the tags of a comparison are those of all its databases', async () => {
  const tagged = (dbId, tag) => database(dbId, { 'x.rbf': { hash: 'x', size: 1, tags: [0] } }, { tag_dictionary: { [tag]: 0 } });
  app = await openApp(`/${COMPARED}`, { routes: { [OLD_URL]: { body: tagged('one', 'arcade') }, [NEW_URL]: { body: tagged('two', 'essential') } } });

  assert.deepEqual(app.view.tagGroups.map(({ dbId, tags }) => [dbId, tags.map(({ name }) => name)]), [['one', ['arcade']], ['two', ['essential']]]);
  assert.equal(app.view.hasEssentialHint, true);
  // Rows are found by name, path and tag, as in any other view.
  assert.equal(app.find('x.rbf').length, 1);
  assert.equal(app.find('arcade').length, 1);
});

test('three and four databases are compared the same way, one added after another or from their link', async () => {
  await openComparison();
  await app.press('compare.setShow', 'all');
  await app.press('compare.openAdding');
  await app.chooser.addUrl(OTHER_URL);
  assert.deepEqual(app.chooser.places, ['A alpha (first)', 'B alpha (second)', 'C other', 'another']);
  const { historyLength } = app;
  await app.chooser.compare();
  assert.equal(app.chooser, null);
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B alpha (second)', 'C other']);
  assert.equal(app.historyLength, historyLength + 1);
  // What it showed of them, it shows of them all.
  assert.equal(app.state.compare.show, 'all');
  await app.press('compare.setShow', 'differences');
  assert.deepEqual(app.view.compared.files, ['cores', 'A gone.rbf', 'games', 'BC hacks', 'BC new.rom', '≠ changed.rom']);

  await app.press('compare.openAdding');
  await app.chooser.addUrl(ONE_URL);
  await app.chooser.compare();
  assert.deepEqual(app.view.compared.files, ['cores', 'A gone.rbf', 'ABC games', 'BC hacks', 'BC new.rom', 'ABC changed.rom']);
  const hash = `#db=${OLD_URL}&db=${NEW_URL}&db=${OTHER_URL}&db=${ONE_URL}&compare`;
  assert.equal(app.hash, hash);

  await app.reload();
  assert.equal(app.hash, hash);
  assert.equal(app.view.heading, '4 compared databases');
  await app.press('compare.remove', 0);
  assert.equal(app.view.heading, '3 compared databases');
  assert.deepEqual(app.view.cards, ['A alpha', 'B other', 'C one']);
  await app.back();
  assert.equal(app.view.heading, '4 compared databases');
  await app.forward();

  // A list fills the free places at once, with the ones that are not there; a compared one joins again
  // by its URL.
  await app.press('compare.remove', 2);
  await app.press('compare.openAdding');
  await app.chooser.addUrl(LIST_URL);
  assert.deepEqual(app.chooser.places, ['A alpha (first)', 'B other', 'C alpha (third)', 'another']);
  await app.chooser.addUrl(OTHER_URL);
  const four = ['A alpha (first)', 'B other (second)', 'C alpha (third)', 'D other (fourth)'];
  assert.deepEqual(app.chooser.places, four);
  await app.chooser.compare();
  assert.deepEqual(app.view.cards, four);
});
