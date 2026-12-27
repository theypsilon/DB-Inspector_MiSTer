import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { selectInspectionKeyBase } from '../../../src/model/selectors.js';
import { countLoadedFiles, selectInspectionKey } from '../../../src/model/views.js';
import { file, openApp } from '../support/app.js';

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

test('Compare, on a loaded database, compares it with whatever is opened next, without asking', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  assert.equal(app.state.compareNext, true);
  // Nothing changes until the other one is open.
  assert.equal(app.view.heading, 'alpha');

  // One that cannot be opened leaves the page waiting for another.
  await app.fetch(MISSING_URL);
  assert.match(app.errorMessage, /404/);
  assert.equal(app.state.compareNext, true);

  await app.fetch(NEW_URL);
  assert.equal(app.prompt, null);
  assert.equal(app.errorMessage, '');
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.state.compareNext, false);
});

test('the database to compare with can come from an upload, a list or the catalog', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  await app.upload(file('new.json', NEW));
  assert.equal(app.prompt, null);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  // Uploads cannot be shared, so the link shows the other database alone.
  assert.equal(app.hash, `#db=${OLD_URL}`);

  await app.fetch(NEW_URL);
  await app.loadAlone();
  await app.press('compareLoaded');
  await app.fetch(LIST_URL);
  const list = app.openChoice();
  // The list's databases are all selected, and only one more can be compared.
  assert.equal(list.openLabel, 'Compare 2 selected databases');
  assert.equal(list.canOpen, false);
  assert.equal(list.canCompare, false);
  list.uncheck('other');
  assert.equal(list.openLabel, 'Compare selected database');
  await list.open();
  assert.equal(app.prompt, null);
  assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
  assert.equal(app.hash, `#db=${NEW_URL}&db=${OLD_URL}&compare`);

  // The catalog has every database opened so far. The one left alone is the page's, in the URL box too.
  await app.press('removeCompared', 1);
  assert.equal(app.databaseUrl, NEW_URL);
  assert.equal(app.state.compare, null);
  await app.press('compareLoaded');
  const catalog = app.openCatalog();
  catalog.click(catalog.names.find((name) => name.includes('other')));
  await catalog.open();
  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
});

test('the loaded database, selected with the one to compare it with, is not compared with itself', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  // The list's databases are all selected, the loaded one among them.
  await app.fetch(LIST_URL);
  const list = app.openChoice();
  assert.deepEqual(list.selectedDbIds, ['alpha', 'other']);
  assert.equal(list.canOpen, true);
  await list.open();

  assert.equal(app.prompt, null);
  assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
  assert.equal(app.hash, `#db=${OLD_URL}&db=${OTHER_URL}&compare`);
});

test('choosing what to compare with can be cancelled, and loading something alone forgets it', async () => {
  app = await openApp('/', { routes: ROUTES });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  await app.press('cancelCompareNext');
  await app.fetch(NEW_URL);
  assert.equal(app.prompt.kind, 'loadMode');
  await app.loadAlone();

  await app.press('compareLoaded');
  await app.back();
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.state.compareNext, false);

  // Back to the start page too.
  await app.press('compareLoaded');
  await app.back();
  assert.equal(app.view.heading, null);
  assert.equal(app.state.compareNext, false);
});

test('a list that arrives in place of the database waiting to be compared has its databases combined', async () => {
  const list = Promise.withResolvers();
  app = await openApp('/', { routes: { ...ROUTES, [LIST_URL]: list.promise } });
  await app.fetch(LIST_URL);
  await app.upload(file('old.json', OLD));
  await app.press('compareLoaded');
  list.resolve(ROUTES[LIST_URL]);
  await app.settle();
  assert.equal(app.view.heading, null);

  const choice = app.openChoice();
  assert.equal(choice.openLabel, 'Open 2 selected databases');
  await choice.open();
  assert.equal(app.view.heading, '2 combined databases');
});

test('the loaded database, opened again to compare, is compared with what its URL holds now', async () => {
  const routes = { ...ROUTES };
  app = await openApp('/', { routes });
  await app.fetch(OLD_URL);
  routes[OLD_URL] = { body: NEW };
  await app.press('compareLoaded');
  await app.fetch(OLD_URL);

  assert.equal(app.prompt, null);
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  // The browser's cached copy would be the loaded one.
  assert.equal(app.browser.requests.at(-1).init.cache, 'no-cache');

  // The catalog's entry of a loaded database does the same.
  await app.press('removeCompared', 1);
  await app.press('compareLoaded');
  const catalog = app.openCatalog();
  const [loaded] = catalog.loaded;
  catalog.click(loaded);
  assert.equal(catalog.canOpen, true);
  await catalog.open();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.browser.requests.at(-1).init.cache, 'no-cache');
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

  // A comparison of one database is that database alone.
  await app.openLink(`#db=${OLD_URL}&compare`);
  assert.equal(app.view.heading, 'alpha');
  assert.equal(app.view.comparison, null);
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

  // Compare, on it, has nothing to wait for.
  await app.press('compareLoaded');
  assert.equal(app.state.compareNext, false);
  await app.fetch(OTHER_URL);
  await app.loadAlone();
  assert.equal(app.view.heading, 'other');
  assert.equal(app.view.comparison, null);
});

test('a database that arrives after the comparison filled up stays out, and says so', async () => {
  const other = Promise.withResolvers();
  app = await openApp('/', { routes: { ...ROUTES, [OTHER_URL]: other.promise } });
  await app.fetch(OLD_URL);
  await app.press('compareLoaded');
  await app.fetch(OTHER_URL);
  assert.equal(app.state.addingMessage, `Fetching ${OTHER_URL}...`);
  await app.upload(file('new.json', NEW));
  assert.deepEqual(app.view.compared.files, DIFFERENCES);

  other.resolve({ body: OTHER });
  await app.settle();
  assert.deepEqual(app.view.compared.files, DIFFERENCES);
  assert.equal(app.errorMessage, `Only 2 databases can be compared at a time, so ${OTHER_URL} was not opened.`);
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
  await app.press('compareLoaded');
  await app.fetch(OTHER_URL);
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B alpha (second)', 'C other']);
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

  // Several can join at once, and a loaded one joins again only when nothing else is selected.
  await app.press('removeCompared', 2);
  await app.press('compareLoaded');
  let catalog = app.openCatalog();
  const named = (dbId) => catalog.names.find((name) => name.includes(dbId));
  ['alpha', 'third'].forEach((dbId) => catalog.check(named(dbId)));
  await catalog.open();
  assert.deepEqual(app.view.cards, ['A alpha', 'B other', 'C third']);
  await app.press('removeCompared', 2);
  await app.press('compareLoaded');
  catalog = app.openCatalog();
  ['other', 'third'].forEach((dbId) => catalog.check(named(dbId)));
  catalog.uncheck(named('third'));
  catalog.check(catalog.loaded.find((name) => name.includes('alpha')));
  await catalog.open();
  assert.deepEqual(app.view.cards, ['A alpha (first)', 'B other (second)', 'C other (third)', 'D alpha (fourth)']);
});
