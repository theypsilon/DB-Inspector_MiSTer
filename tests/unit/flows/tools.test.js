import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import { createAppModel } from '../../../src/model/appModel.js';
import { file, holdBack, openApp } from '../support/app.js';

// The page's two tools, the inspector and Compare: each keeps its own databases, FILTER, loads and link
// while the page shows the other one, and the ways to take databases from one to the other. Compare's
// own flows are in compare.test.js.

const url = (name) => `https://example.com/tools/${name}`;
const OLD_URL = url('old.json');
const NEW_URL = url('new.json');
const OTHER_URL = url('other.json');
const [ONE_URL, TWO_URL, THREE_URL] = ['one.json', 'two.json', 'three.json'].map(url);
const LIST_URL = url('downloader.ini');
const SINGLE_LIST_URL = url('single.ini');
const MISSING_URL = url('missing.json');

function database(dbId, files, options = {}) {
  return { db_id: dbId, v: 1, timestamp: 1710000000, base_files_url: 'https://example.com/files/', files, folders: {}, ...options };
}

const CORE = { hash: 'k', size: 1, tags: ['arcade'] };
const GAME = { hash: 'g', size: 1, tags: ['console'] };
// Two versions of one database, another one that hides its console files by default, and three more.
const OLD = database('alpha', { 'cores/gone.rbf': CORE, 'games/a.rom': GAME });
const NEW = database('alpha', { 'cores/new.rbf': CORE, 'games/a.rom': GAME }, { timestamp: 1720000000 });
const OTHER = database('other', { 'games/b.rom': GAME, 'cores/other.rbf': CORE }, { default_options: { filter: '!console' } });
const [ONE, TWO, THREE] = ['one', 'two', 'three'].map((dbId) => database(dbId, { [`cores/${dbId}.rbf`]: CORE }));
// A list with [mister]'s filter, a version of alpha with a filter of its own, and another database.
const listOf = (alphaUrl) => `[mister]\nfilter=arcade\n\n[alpha]\ndb_url=${alphaUrl}\nfilter=!beta\n\n[other]\ndb_url=${OTHER_URL}\n`;

const ROUTES = {
  [OLD_URL]: { body: OLD },
  [NEW_URL]: { body: NEW },
  [OTHER_URL]: { body: OTHER },
  [ONE_URL]: { body: ONE },
  [TWO_URL]: { body: TWO },
  [THREE_URL]: { body: THREE },
  [LIST_URL]: { contentType: 'text/plain', body: listOf(OLD_URL) },
  [SINGLE_LIST_URL]: { contentType: 'text/plain', body: `[alpha]\ndb_url=${OLD_URL}\nfilter=!beta\n` },
  [MISSING_URL]: { status: 404, contentType: 'text/plain', body: 'missing' },
};
const RUNTIME_CATALOG_URL = 'https://raw.githubusercontent.com/theypsilon/Update_All_MiSTer/master/src/update_all/databases.py';
const MULTIDATABASES_CATALOG_URL = 'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/main/README.md';
// A catalog with both versions of alpha, and the other one.
const CATALOG_ROUTES = {
  ...ROUTES,
  [RUNTIME_CATALOG_URL]: {
    contentType: 'text/plain',
    body: [['alpha', OLD_URL, 'Alpha'], ['alpha', NEW_URL, 'New alpha'], ['other', OTHER_URL, 'The other one']]
      .map(([dbId, address, title], index) => `self.db_${index} = Database(db_id='${dbId}', db_url='${address}', title='${title}')`)
      .join('\n'),
  },
  [MULTIDATABASES_CATALOG_URL]: { contentType: 'text/plain', body: `| [Other](other/) | More | [Inspect](https://theypsilon.github.io/DB-Inspector_MiSTer/#db=${OTHER_URL}) |` },
};

const linkOf = (...urls) => `#${urls.map((address) => `db=${address}`).join('&')}`;

let app;
let held;
afterEach(() => app?.close());

// Opens the page at `path`, with the answers of `urls` held back.
async function openWith(path, ...urls) {
  held = holdBack(ROUTES, ...urls);
  app = await openApp(path, { routes: held.routes });
}

// The URLs requested since the last call, the catalog's aside.
function requestsSince() {
  const all = () => app.browser.requests.map((request) => request.url).filter((address) => address.startsWith('https://example.com/'));
  let seen = all().length;
  return () => {
    const next = all().slice(seen);
    seen += next.length;
    return next;
  };
}

async function clearShown() {
  await app.clearDatabases();
  await app.answer('clearDatabases', true);
}

describe('the switch', () => {
  test('goes to Compare, with nothing to compare yet, and back, each with its link', async () => {
    await openWith('/');
    assert.equal(app.tool, 'inspect');
    assert.equal(app.chooser, null);
    await app.switchTo('compare');
    assert.equal(app.tool, 'compare');
    assert.equal(app.hash, '#compare');
    assert.deepEqual(app.chooser.places, ['−', '+']);
    assert.equal(app.historyLength, 2);
    // It is there already: nothing happens, not even to what is open over it.
    await app.switchTo('compare');
    assert.equal(app.historyLength, 2);
    await app.switchTo('inspect');
    app.openCatalog();
    await app.switchTo('inspect');
    assert.equal(app.state.catalogModalOpen, true);
    await app.escape();
    await app.back();

    await app.back();
    assert.equal(app.tool, 'inspect');
    assert.equal(app.hash, '');
    await app.forward();
    assert.equal(app.tool, 'compare');
    await app.switchTo('inspect');
    assert.equal(app.tool, 'inspect');
    assert.equal(app.hash, '');
    app.close();

    // The FILTER to compare under is there already.
    await openWith('/#compare&filter=arcade');
    await app.switchTo('inspect');
    await app.switchTo('compare');
    assert.equal(app.hash, '#compare&filter=arcade');
    assert.equal(app.compareFilter, 'arcade');
  });

  test('takes the loaded database to Compare, chosen already, with the FILTER the user typed', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.typeFilter('console');
    const requests = requestsSince();
    await app.switchTo('compare');
    assert.deepEqual(app.chooser.places, ['− alpha', '+']);
    assert.equal(app.hash, `${linkOf(OLD_URL)}&compare&filter=console`);
    await app.chooser.addUrl(NEW_URL);
    await app.chooser.compare();
    assert.equal(app.compareFilter, 'console');
    assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
    assert.deepEqual(requests(), [NEW_URL]);

    // The inspector is as it was left.
    await app.switchTo('inspect');
    assert.equal(app.view.heading, 'alpha');
    assert.equal(app.filter, 'console');
    assert.equal(app.hash, `${linkOf(OLD_URL)}&filter=console`);
    assert.deepEqual(requests(), []);
    app.close();

    // A default is not the user's: it would hide what differs.
    await openWith(`/${linkOf(OTHER_URL)}`);
    assert.equal(app.filter, '!console');
    await app.switchTo('compare');
    assert.equal(app.compareFilter, '');
    assert.equal(app.hash, `${linkOf(OTHER_URL)}&compare`);
  });

  test('compares combined databases at once, as many as can be, and Combine gives them their filters back', async () => {
    await openWith(`/${linkOf(OLD_URL, OTHER_URL)}&filter=console&filter.other=arcade`);
    assert.equal(app.view.heading, '2 combined databases');
    const combined = app.hash;
    await app.switchTo('compare');
    assert.equal(app.view.heading, '2 compared databases');
    // Both get the same FILTER: an own filter would hide from one what the other shows.
    assert.deepEqual(app.view.compared.files, ['games', '− a.rom', '+ b.rom']);
    assert.equal(app.hash, `${linkOf(OLD_URL, OTHER_URL)}&compare&filter=console`);
    assert.equal(app.historyLength, 2);

    // They are the ones that are loaded, so nothing is asked.
    await app.press('combineCompared');
    assert.equal(app.prompt, null);
    assert.equal(app.tool, 'inspect');
    assert.equal(app.view.heading, '2 combined databases');
    assert.equal(app.ownFilter('other'), 'arcade');
    assert.equal(app.hash, combined);
    app.close();

    await openWith(`/${linkOf(OLD_URL, OTHER_URL, ONE_URL, TWO_URL)}`);
    await app.switchTo('compare');
    assert.equal(app.view.heading, '4 compared databases');
    app.close();

    // More than that are to be chosen from.
    await openWith(`/${linkOf(OLD_URL, OTHER_URL, ONE_URL, TWO_URL, THREE_URL)}&filter=arcade`);
    await app.switchTo('compare');
    assert.deepEqual(app.chooser.places, ['−', '+']);
    assert.equal(app.hash, '#compare&filter=arcade');
    assert.equal(app.chooser.entries.filter(({ dbUrl }) => dbUrl.startsWith('https://example.com/tools/')).length, 5);
  });

  test('keeps what each tool has: other databases in one leave the other as it was', async () => {
    await openWith(`/${linkOf(OLD_URL, NEW_URL)}&compare&filter=arcade`);
    const compared = app.hash;
    await app.press('compare.showOnlyDifferences', false);
    await app.switchTo('inspect');
    assert.equal(app.view.heading, null);
    assert.equal(app.hash, '');

    await app.fetch(OTHER_URL);
    await app.typeFilter('arcade');
    await app.addFiles(file('one.json', ONE));
    const requests = requestsSince();
    await app.switchTo('compare');
    assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
    assert.equal(app.state.compare.show, 'all');
    assert.equal(app.hash, compared.replace('&compare', '&compare=all'));

    await app.press('compare.remove', 0);
    await app.chooser.addUrl(ONE_URL);
    await app.press('compare.setSearch', 'one');
    await app.switchTo('inspect');
    assert.equal(app.view.heading, 'other');
    assert.equal(app.filter, 'arcade');
    assert.equal(app.hash, `${linkOf(OTHER_URL)}&filter=arcade`);
    assert.equal(app.uploads.rows.length, 1);

    // What is chosen, its list and the search in it, too.
    await app.switchTo('compare');
    assert.deepEqual(app.chooser.sources, [NEW_URL, ONE_URL]);
    assert.equal(app.chooser.state.search, 'one');
    assert.equal(app.hash, `${linkOf(NEW_URL, ONE_URL)}&compare=choose&filter=arcade`);
    assert.deepEqual(requests(), [ONE_URL]);
  });

  test('takes what is loaded now while Compare has only what it took before', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.switchTo('compare');
    await app.switchTo('inspect');
    // Nothing new to take: it is as it was.
    const { compare } = app.state;
    await app.switchTo('compare');
    assert.equal(app.state.compare, compare);

    await app.switchTo('inspect');
    await app.fetch(OTHER_URL);
    await app.combine();
    await app.switchTo('compare');
    assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
    await app.switchTo('inspect');
    await app.typeSharedFilter('arcade');
    await app.switchTo('compare');
    assert.equal(app.compareFilter, 'arcade');

    // Once it changes, it is Compare's own.
    await app.typeCompareFilter('console');
    await app.switchTo('inspect');
    await app.typeSharedFilter('beta');
    await app.switchTo('compare');
    assert.equal(app.compareFilter, 'console');
    await app.typeCompareFilter('arcade');
    await app.press('compare.swap');
    await app.switchTo('inspect');
    await app.switchTo('compare');
    assert.deepEqual(app.view.cards, ['− other', '+ alpha']);
  });

  test('leaves what changed in Compare as it is, however little', async () => {
    // The switch would take what the inspector has by then, if Compare had nothing of its own.
    const comeBack = async () => {
      await app.openLink(linkOf(THREE_URL));
      await app.switchTo('compare');
    };
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.switchTo('compare');
    await app.chooser.addUrl(ONE_URL);
    await comeBack();
    assert.deepEqual(app.chooser.sources, [OLD_URL, ONE_URL]);
    app.close();

    // Another database in the place of the one the switch took there.
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.switchTo('compare');
    await app.chooser.remove(0);
    await app.chooser.addUrl(ONE_URL);
    await comeBack();
    assert.deepEqual(app.chooser.sources, [ONE_URL]);
    app.close();

    await openWith(`/${linkOf(OLD_URL, OTHER_URL)}`);
    await app.switchTo('compare');
    await app.press('compare.showOnlyDifferences', false);
    await comeBack();
    assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
    app.close();

    // A comparison on its way.
    await openWith(`/${linkOf(OLD_URL, NEW_URL)}&compare`, NEW_URL);
    await comeBack();
    assert.equal(app.state.compare.loadingMessage, 'Fetching 2 databases...');
    held.answer(NEW_URL);
    await app.settle();
    assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
  });

  test('keeps the details and the anchor of each tool in its link', async () => {
    await openWith(`/${linkOf(OLD_URL)}&detailed&at=files`);
    await app.switchTo('compare');
    assert.equal(app.hash, `${linkOf(OLD_URL)}&compare`);
    await app.switchTo('inspect');
    assert.equal(app.hash, `${linkOf(OLD_URL)}&detailed&at=files`);
  });

  test('puts in its link the FILTER typed just before leaving it, once it is back', async () => {
    const [alone, several] = [linkOf(OLD_URL), linkOf(OLD_URL, OTHER_URL)];
    for (const [hash, typeIn, tool, other] of [
      [alone, 'typeFilter', 'inspect', 'compare'],
      [several, 'typeSharedFilter', 'inspect', 'compare'],
      [`${several}&compare`, 'typeCompareFilter', 'compare', 'inspect'],
    ]) {
      await openWith(`/${hash}`);
      await app[typeIn]('arcade', { pause: false });
      await app.switchTo(other);
      const away = app.hash;
      await app.pause();
      assert.equal(app.hash, away);
      await app.switchTo(tool);
      assert.equal(app.hash, `${hash}&filter=arcade`);
      app.close();
    }
  });

  test('closes the pickers, and a question goes without an answer', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    app.openCatalog();
    await app.switchTo('compare');
    assert.equal(app.state.catalogModalOpen, false);
    await app.switchTo('inspect');

    await app.fetch(OTHER_URL);
    assert.equal(app.prompt.kind, 'loadMode');
    await app.switchTo('compare');
    assert.equal(app.prompt, null);
    await app.switchTo('inspect');
    assert.equal(app.view.heading, 'alpha');
    assert.equal(app.hash, linkOf(OLD_URL));
    // Opened again, it asks again.
    await app.fetch(OTHER_URL);
    await app.combine();
    assert.equal(app.view.heading, '2 combined databases');

    await app.switchTo('compare');
    await app.press('compare.openAdding');
    await app.switchTo('inspect');
    await app.switchTo('compare');
    assert.equal(app.chooser, null);
    assert.equal(app.view.heading, '2 compared databases');
    app.close();

    // One about what was opening in place of the loaded database leaves neither of them.
    await openWith(`/${linkOf(OTHER_URL)}&filter=arcade`);
    const requests = requestsSince();
    await app.fetch(SINGLE_LIST_URL);
    await app.loadAlone();
    assert.equal(app.prompt.kind, 'filterOverride');
    await app.switchTo('compare');
    assert.equal(app.prompt, null);
    await app.switchTo('inspect');
    assert.equal(app.view.heading, null);
    assert.equal(app.hash, '');
    assert.deepEqual(requests(), [SINGLE_LIST_URL]);
  });

  test('starts at the top of the page only with something new to show', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    const arrivals = () => app.state.arrivals;
    const steps = [
      [() => app.switchTo('compare'), 1],
      [() => app.switchTo('inspect'), 0],
      [() => app.switchTo('compare'), 0],
      [() => app.chooser.addUrl(NEW_URL), 0],
      [() => app.chooser.compare(), 1],
      [() => app.back(), 0],
      [() => app.forward(), 0],
      [() => app.press('compare.openAdding').then(() => app.chooser.addUrl(ONE_URL)).then(() => app.chooser.compare()), 0],
      [() => clearShown(), 1],
      [() => app.switchTo('inspect'), 0],
    ];
    for (const [index, [step, expected]] of steps.entries()) {
      const before = arrivals();
      await step();
      assert.equal(arrivals() - before, expected, `step ${index}`);
    }
  });
});

describe('the page opens', () => {
  test('in the tool its link belongs to, which says what it is fetching from the start', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    assert.equal(app.tool, 'inspect');
    // A page that has not started yet.
    const openedAt = (hash) => {
      app.browser.window.history.replaceState(null, '', `/${hash}`);
      const { tool, databaseUrl, compare } = createAppModel().getState();
      return { tool, databaseUrl, loading: compare.loadingMessage };
    };
    assert.deepEqual(openedAt(linkOf(OLD_URL)), { tool: 'inspect', databaseUrl: OLD_URL, loading: '' });
    assert.deepEqual(openedAt('#compare'), { tool: 'compare', databaseUrl: '', loading: '' });
    assert.deepEqual(openedAt(`${linkOf(OLD_URL)}&compare`), { tool: 'compare', databaseUrl: '', loading: '' });
    assert.deepEqual(openedAt(`${linkOf(OLD_URL, NEW_URL)}&compare=choose`), { tool: 'compare', databaseUrl: '', loading: '' });
    const five = linkOf(OLD_URL, NEW_URL, ONE_URL, TWO_URL, THREE_URL);
    assert.deepEqual(openedAt(`${five}&compare=all`), { tool: 'compare', databaseUrl: '', loading: 'Fetching 4 databases...' });
  });

  test("with a link's own errors in the tool that shows it", async () => {
    await openWith('/#compare&z=damaged');
    assert.equal(app.tool, 'compare');
    assert.equal(app.errorMessage, 'This link is damaged, so what it names could not be opened.');
    assert.equal(app.state.errorMessage, '');
  });

  test('with the databases of the catalog that a comparison names by their db_id', async () => {
    held = holdBack(CATALOG_ROUTES, RUNTIME_CATALOG_URL);
    app = await openApp('/#db=alpha&db=OTHER&compare', { routes: held.routes });
    assert.equal(app.state.compare.loadingMessage, 'Finding 2 databases in the catalog...');
    held.answer(RUNTIME_CATALOG_URL);
    await app.settle();
    assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
    assert.equal(app.hash, `${linkOf(OLD_URL, OTHER_URL)}&compare`);

    // To choose from, too, and one the catalog does not have says so.
    await app.openLink('#db=alpha&compare');
    assert.deepEqual(app.chooser.places, ['− alpha', '+']);
    assert.equal(app.hash, `${linkOf(OLD_URL)}&compare`);
    await app.openLink('#db=nowhere&compare');
    assert.deepEqual(app.chooser.places, ['−', '+']);
    assert.equal(app.errorMessage, 'The catalog has no database with db_id nowhere.');
    app.close();

    // Typed over a comparison, which does not stay while they are found.
    held = holdBack(CATALOG_ROUTES, RUNTIME_CATALOG_URL);
    app = await openApp(`/${linkOf(ONE_URL, TWO_URL)}&compare`, { routes: held.routes });
    assert.equal(app.view.heading, '2 compared databases');
    await app.openLink('#db=alpha&compare');
    assert.equal(app.view.heading, null);
    assert.equal(app.state.compare.loadingMessage, 'Finding alpha in the catalog...');
    held.answer(RUNTIME_CATALOG_URL);
    await app.settle();
    assert.deepEqual(app.chooser.places, ['− alpha', '+']);
  });
});

describe('Back and Forward', () => {
  test('go from one tool to the other as each was left, without reading anything again', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.typeFilter('arcade');
    await app.switchTo('compare');
    await app.chooser.addFiles(file('new.json', NEW));
    const { databases } = app.state;
    const requests = requestsSince();
    await app.back();
    assert.equal(app.tool, 'inspect');
    assert.equal(app.state.databases, databases);
    assert.equal(app.filter, 'arcade');
    await app.forward();
    assert.equal(app.tool, 'compare');
    assert.deepEqual(app.chooser.sources, [OLD_URL, 'new.json']);
    assert.deepEqual(requests(), []);
  });

  test('open what their link names when the tool has something else by then', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.switchTo('compare');
    await app.chooser.addUrl(NEW_URL);
    await app.chooser.compare();
    await app.switchTo('inspect');
    await app.fetch(OTHER_URL);
    await app.loadAlone();
    await app.switchTo('compare');
    await app.press('compare.remove', 0);
    // Over the last two steps in Compare, to the inspector as it is, then to the comparison it had, and
    // to the database the inspector had.
    await app.back();
    assert.equal(app.view.heading, '2 compared databases');
    await app.back();
    assert.equal(app.view.heading, 'other');
    await app.back();
    assert.equal(app.tool, 'inspect');
    assert.equal(app.view.heading, 'alpha');
    assert.equal(app.hash, linkOf(OLD_URL));
    await app.back();
    assert.equal(app.view.heading, '2 compared databases');
    assert.equal(app.hash, `${linkOf(OLD_URL, NEW_URL)}&compare`);
  });

  test('close what was open over the tool they leave, and let in what arrived for the one they go to', async () => {
    await openWith('/#compare', OTHER_URL);
    await app.openLink(linkOf(OLD_URL));
    await app.fetch(OTHER_URL);
    app.openCatalog();
    await app.back();
    assert.equal(app.tool, 'compare');
    assert.equal(app.state.catalogModalOpen, false);
    held.answer(OTHER_URL);
    await app.settle();
    assert.equal(app.prompt, null);
    await app.forward();
    assert.equal(app.prompt.kind, 'loadMode');
    // The question goes with its tool as well.
    await app.back();
    assert.equal(app.prompt, null);
    await app.forward();
    assert.equal(app.view.heading, 'alpha');
  });

  test('a link of the other tool typed in the address opens there', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.openLink(`${linkOf(OLD_URL, OTHER_URL)}&compare`);
    assert.deepEqual(app.view.cards, ['− alpha', '+ other']);
    await app.openLink(linkOf(OTHER_URL));
    assert.equal(app.tool, 'inspect');
    assert.equal(app.view.heading, 'other');
    assert.equal(app.filter, '!console');
    await app.openLink('#detailed');
    assert.equal(app.view.heading, null);
    await app.openLink('#compare');
    assert.deepEqual(app.chooser.places, ['−', '+']);
  });
});

describe('what a tool reads while the page shows the other one', () => {
  test('waits for it, whatever the other one does meanwhile', async () => {
    await openWith('/', OLD_URL);
    await app.fetch(OLD_URL);
    await app.switchTo('compare');
    // Ending what this one reads is nothing to the other.
    await app.openLink('#compare&filter=arcade');
    await clearShown();
    assert.equal(app.state.loadingMessage, `Fetching ${OLD_URL}...`);
    assert.deepEqual(app.chooser.places, ['−', '+']);
    await app.chooser.addUrl(ONE_URL);
    await app.chooser.addUrl(TWO_URL);
    await app.chooser.compare();
    const { state, hash } = app;
    held.answer(OLD_URL);
    await app.settle();
    assert.equal(app.state, state);
    assert.equal(app.hash, hash);

    await app.switchTo('inspect');
    assert.equal(app.view.heading, 'alpha');
    assert.equal(app.state.loadingMessage, '');
    assert.equal(app.hash, linkOf(OLD_URL));
    await app.switchTo('compare');
    assert.equal(app.view.heading, '2 compared databases');
    assert.equal(app.hash, `${linkOf(ONE_URL, TWO_URL)}&compare`);
  });

  test('goes on with the FILTER it was opened with, and with what the page says meanwhile', async () => {
    held = holdBack(CATALOG_ROUTES, OLD_URL, ONE_URL);
    app = await openApp(`/${linkOf(OTHER_URL)}&filter=arcade`, { routes: held.routes });
    const catalog = app.openCatalog();
    catalog.click('Alpha (alpha)');
    await catalog.open();
    await app.loadAlone();
    // Clear, in Compare, ends what Compare reads and nothing else.
    const clearCompare = async () => {
      await app.switchTo('compare');
      await clearShown();
      await app.switchTo('inspect');
    };
    await clearCompare();
    assert.equal(app.state.loadingMessage, `Fetching ${OLD_URL}...`);
    held.answer(OLD_URL);
    await app.settle();
    assert.equal(app.view.heading, 'alpha');
    assert.equal(app.filter, 'arcade');

    await app.fetch(ONE_URL);
    await clearCompare();
    assert.equal(app.state.addingMessage, `Fetching ${ONE_URL}...`);
  });

  test('a question about it waits as well, and a list to choose from', async () => {
    await openWith(`/${linkOf(OLD_URL)}`, OTHER_URL, LIST_URL);
    await app.fetch(OTHER_URL);
    await app.switchTo('compare');
    held.answer(OTHER_URL);
    await app.settle();
    assert.equal(app.prompt, null);
    await app.switchTo('inspect');
    assert.equal(app.prompt.kind, 'loadMode');
    await app.combine();
    assert.equal(app.view.heading, '2 combined databases');

    await app.fetch(LIST_URL);
    await app.switchTo('compare');
    held.answer(LIST_URL);
    await app.settle();
    assert.equal(app.state.choicePickerOpen, false);
    await app.switchTo('inspect');
    assert.equal(app.state.choicePickerOpen, true);
    assert.equal(app.openChoice().names.length, 2);
  });

  test('several databases are all read, and open once it is back', async () => {
    const urls = [ONE_URL, TWO_URL, THREE_URL];
    await openWith('/', ...urls);
    await app.openLink(linkOf(...urls));
    await app.switchTo('compare');
    held.answer(ONE_URL);
    held.answer(TWO_URL);
    held.answer(THREE_URL);
    await app.settle();
    assert.equal(app.state.databases.length, 0);
    await app.switchTo('inspect');
    assert.equal(app.view.heading, '3 combined databases');
    assert.equal(app.hash, linkOf(...urls));
    app.close();

    // More than are read at a time, too.
    const many = Array.from({ length: 9 }, (_, index) => ({ dbId: `db${index}`, address: url(`db${index}.json`) }));
    const routes = {
      ...Object.fromEntries(many.map(({ dbId, address }) => [address, { body: database(dbId, {}) }])),
      [LIST_URL]: { contentType: 'text/plain', body: many.map(({ dbId, address }) => `[${dbId}]\ndb_url=${address}\n`).join('\n') },
    };
    held = holdBack(routes, ...many.map(({ address }) => address));
    app = await openApp(`/${linkOf(LIST_URL)}`, { routes: held.routes });
    const requests = requestsSince();
    await app.openChoice().open();
    await app.switchTo('compare');
    for (const { address } of many) {
      held.answer(address);
      await app.settle();
    }
    assert.equal(requests().length, 9);
    await app.switchTo('inspect');
    assert.equal(app.view.heading, '9 combined databases');
  });

  test("Compare's, too: a comparison from a link, and a database being chosen", async () => {
    await openWith(`/${linkOf(OLD_URL, NEW_URL)}&compare`, OLD_URL);
    await app.switchTo('inspect');
    held.answer(OLD_URL);
    await app.settle();
    assert.deepEqual(app.state.compare.databases, []);
    assert.equal(app.hash, '');
    await app.switchTo('compare');
    assert.equal(app.view.heading, '2 compared databases');
    assert.equal(app.hash, `${linkOf(OLD_URL, NEW_URL)}&compare`);

    held.hold(ONE_URL);
    await app.press('compare.remove', 0);
    await app.chooser.addUrl(ONE_URL);
    await app.switchTo('inspect');
    held.answer(ONE_URL);
    await app.settle();
    await app.switchTo('compare');
    assert.deepEqual(app.chooser.places, ['− alpha', '+ one', 'another']);
    assert.equal(app.hash, `${linkOf(NEW_URL, ONE_URL)}&compare=choose`);
  });

  test('is over once the tool opens something else', async () => {
    await openWith(`/${linkOf(OLD_URL)}`, NEW_URL, ONE_URL);
    // What the inspector was reading, when Combine shows the compared databases in it.
    await app.openLink(linkOf(ONE_URL));
    await app.switchTo('compare');
    await app.chooser.addUrl(TWO_URL);
    await app.chooser.addUrl(THREE_URL);
    await app.chooser.compare();
    held.answer(ONE_URL);
    await app.settle();
    await app.press('combineCompared');
    assert.equal(app.view.heading, '2 combined databases');
    assert.deepEqual(app.view.cards, ['two', 'three']);

    // What Compare was reading, when "Compare with…" starts another choice.
    await app.openLink(`${linkOf(NEW_URL, TWO_URL)}&compare`);
    await app.openLink(linkOf(OTHER_URL));
    held.answer(NEW_URL);
    await app.settle();
    await app.press('compareWithLoaded');
    assert.deepEqual(app.chooser.places, ['− other', '+']);
    assert.equal(app.hash, `${linkOf(OTHER_URL)}&compare`);
  });
});

describe('Compare with…, on a loaded database', () => {
  test('starts a choice with it, and the inspector stays as it was', async () => {
    const routes = { ...ROUTES };
    app = await openApp(`/${linkOf(OLD_URL)}`, { routes });
    await app.typeFilter('arcade');
    await app.press('compareWithLoaded');
    assert.equal(app.tool, 'compare');
    assert.deepEqual(app.chooser.places, ['− alpha', '+']);
    assert.equal(app.hash, `${linkOf(OLD_URL)}&compare&filter=arcade`);
    // Chosen again, it is compared with what its URL holds now, which the browser's cached copy would not be.
    routes[OLD_URL] = { body: NEW };
    await app.chooser.addUrl(OLD_URL);
    assert.equal(app.browser.requests.findLast((request) => request.url === OLD_URL).init.cache, 'no-cache');
    await app.chooser.compare();
    assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf', '+ new.rbf']);

    await app.switchTo('inspect');
    assert.equal(app.view.heading, 'alpha');
    assert.ok(app.view.files.includes('gone.rbf'));
    assert.equal(app.filter, 'arcade');
    // What is opened next still asks there.
    await app.fetch(OTHER_URL);
    assert.equal(app.prompt.kind, 'loadMode');
    assert.equal(app.prompt.incomingCount, 1);
  });

  test('starts another choice in place of a comparison, which Back returns to', async () => {
    const compared = `${linkOf(OLD_URL, NEW_URL)}&compare=all&detailed&at=files`;
    await openWith(`/${compared}`);
    await app.openLink(linkOf(OTHER_URL));
    const { arrivals } = app.state;
    await app.press('compareWithLoaded');
    assert.deepEqual(app.chooser.places, ['− other', '+']);
    assert.equal(app.state.arrivals, arrivals + 1);
    // Nothing of the comparison stays, neither how much of it was shown nor its anchor, but that rows show
    // their details.
    assert.equal(app.state.compare.show, 'differences');
    assert.equal(app.hash, `${linkOf(OTHER_URL)}&compare&detailed`);
    await app.back();
    assert.equal(app.view.heading, 'other');
    await app.back();
    assert.equal(app.view.heading, '2 compared databases');
    assert.equal(app.hash, compared);
    app.close();

    // Or of what only the switch took there, which nobody chose.
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.switchTo('compare');
    await app.openLink(linkOf(OTHER_URL));
    await app.press('compareWithLoaded');
    assert.deepEqual(app.chooser.places, ['− other', '+']);
  });

  test('joins the databases being chosen, unless it is there or there is no place left', async () => {
    await openWith(`/${linkOf(ONE_URL)}&compare&filter=console`);
    await app.openLink(linkOf(OLD_URL));
    await app.typeFilter('arcade');
    const { arrivals } = app.state;
    await app.press('compareWithLoaded');
    assert.deepEqual(app.chooser.places, ['− one', '+ alpha', 'another']);
    assert.equal(app.state.arrivals, arrivals + 1);
    // Under the FILTER of the choice, when it has one.
    assert.equal(app.hash, `${linkOf(ONE_URL, OLD_URL)}&compare=choose&filter=console`);

    await app.switchTo('inspect');
    await app.press('compareWithLoaded');
    assert.deepEqual(app.chooser.places, ['− one', '+ alpha', 'another']);
    assert.equal(app.errorMessage, '');

    await app.chooser.addUrl(TWO_URL);
    await app.chooser.addUrl(THREE_URL);
    const four = ['A one', 'B alpha', 'C two', 'D three'];
    await app.openLink(linkOf(OTHER_URL));
    await app.press('compareWithLoaded');
    assert.deepEqual(app.chooser.places, four);
    assert.equal(app.errorMessage, 'Four is the most: remove one to add another.');
    // It says so of the one that did not fit, and no longer once it is there already.
    await app.openLink(linkOf(OLD_URL));
    await app.press('compareWithLoaded');
    assert.deepEqual(app.chooser.places, four);
    assert.equal(app.errorMessage, '');
    app.close();

    // Without one, under the one it brings.
    await openWith(`/${linkOf(ONE_URL)}&compare`);
    await app.openLink(`${linkOf(OLD_URL)}&filter=arcade`);
    await app.press('compareWithLoaded');
    assert.equal(app.hash, `${linkOf(ONE_URL, OLD_URL)}&compare=choose&filter=arcade`);
  });

  test('an uploaded database is the same one again too', async () => {
    await openWith('/');
    await app.upload(file('old.json', OLD));
    await app.press('compareWithLoaded');
    assert.deepEqual(app.chooser.sources, ['old.json']);
    await app.chooser.addUrl(ONE_URL);
    await app.switchTo('inspect');
    await app.press('compareWithLoaded');
    assert.deepEqual(app.chooser.sources, ['old.json', ONE_URL]);
  });
});

describe('Compare the two, of databases that cannot be combined', () => {
  test('a version of the loaded database, opened to combine it, is compared with it, and the loaded one stays', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.typeFilter('arcade');
    await app.fetch(NEW_URL);
    await app.combine();
    assert.equal(app.prompt.kind, 'replaceLoaded');
    await app.compareTheTwo();
    assert.equal(app.prompt, null);
    assert.equal(app.tool, 'compare');
    assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
    assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf', '+ new.rbf']);
    assert.equal(app.hash, `${linkOf(OLD_URL, NEW_URL)}&compare&filter=arcade`);

    await app.back();
    assert.equal(app.tool, 'inspect');
    assert.equal(app.view.heading, 'alpha');
    assert.ok(app.view.files.includes('gone.rbf'));
    assert.equal(app.filter, 'arcade');
  });

  test('the loaded database, read again with other content, too', async () => {
    const routes = { ...ROUTES };
    app = await openApp(`/${linkOf(OLD_URL)}`, { routes });
    routes[OLD_URL] = { body: NEW };
    await app.fetch(OLD_URL);
    await app.compareTheTwo();
    assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf', '+ new.rbf']);
    assert.equal(app.hash, `${linkOf(OLD_URL, OLD_URL)}&compare`);
  });

  test('among several, the others are combined, and it takes the place of a comparison', async () => {
    await openWith(`/${linkOf(ONE_URL, TWO_URL)}&compare`);
    await app.openLink(linkOf(NEW_URL, OTHER_URL));
    await app.typeSharedFilter('arcade');
    await app.giveOwnFilter('alpha');
    await app.typeOwnFilter('alpha', 'console');
    await app.addFiles(file('old.json', OLD), file('three.json', THREE));
    await app.openUploads();
    await app.openChoice().open();
    await app.combine();
    await app.compareTheTwo();
    assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
    assert.equal(app.compareFilter, 'arcade');
    await app.switchTo('inspect');
    assert.deepEqual(app.view.cards, ['alpha', 'other', 'three']);
    assert.ok(app.view.files.includes('three.rbf'));
    // The loaded version of alpha stays, which the link names.
    assert.ok(app.hash.startsWith(linkOf(NEW_URL, OTHER_URL)), app.hash);
    assert.equal(app.ownFilter('alpha'), 'console');
  });

  test('two that a picker cannot select together are read and compared, from files', async () => {
    await openWith(`/${linkOf(OTHER_URL)}`);
    await app.addFiles(file('old.json', OLD), file('new.json', NEW));
    await app.openUploads();
    const picker = app.openChoice();
    assert.deepEqual(picker.selected, ['alpha (old.json)']);
    picker.click('alpha (new.json)');
    assert.equal(picker.conflict.incoming.origin, 'new.json');
    await picker.compareConflict();
    assert.equal(app.tool, 'compare');
    assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf', '+ new.rbf']);
    // Uploads cannot be shared.
    assert.equal(app.hash, '#compare');

    // The inspector stays as it was, with the files still waiting in its Upload card.
    await app.back();
    assert.equal(app.view.heading, 'other');
    assert.equal(app.uploads.rows.length, 2);
    assert.equal(app.state.choicePickerOpen, false);
  });

  // Offers the databases of a list and a file, one of each with alpha's db_id, and compares those two.
  async function compareListed(alphaUrl, setUp) {
    await app.addFiles(file('downloader.ini', listOf(alphaUrl)), file('new.json', NEW));
    await app.openUploads();
    const picker = app.openChoice();
    setUp?.(picker);
    assert.deepEqual(picker.selectedDbIds, ['alpha', 'other']);
    picker.click(picker.names.find((name) => name.includes('new.json')));
    await picker.compareConflict();
    await app.press('clearUploads');
  }

  test('from a list, under the [mister] filter chosen with them, or else the FILTER the user typed', async () => {
    await openWith(`/${linkOf(OTHER_URL)}`);
    await app.typeFilter('console');
    await compareListed(OLD_URL);
    assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
    // Not under the filter of a section, which would hide some of what differs.
    assert.equal(app.compareFilter, 'arcade');
    assert.deepEqual(app.view.compared.files, ['cores', '− gone.rbf', '+ new.rbf']);
    assert.equal(app.hash, `${linkOf(OLD_URL)}&compare&filter=arcade`);

    await app.switchTo('inspect');
    await compareListed(OLD_URL, (picker) => picker.setMister(null));
    assert.equal(app.compareFilter, 'console');
    assert.deepEqual(app.view.compared.files, []);
  });

  test('of the catalog, under the FILTER the user typed, and not a default', async () => {
    app = await openApp(`/${linkOf(OTHER_URL)}`, { routes: CATALOG_ROUTES });
    const compareBoth = async () => {
      const catalog = app.openCatalog();
      catalog.click('Alpha (alpha)');
      catalog.click('New alpha (alpha)');
      await catalog.compareConflict();
    };
    assert.equal(app.filter, '!console');
    await compareBoth();
    assert.deepEqual(app.view.cards, ['− alpha (first)', '+ alpha (second)']);
    assert.equal(app.compareFilter, '');
    assert.equal(app.hash, `${linkOf(OLD_URL, NEW_URL)}&compare`);

    await app.switchTo('inspect');
    await app.typeFilter('arcade');
    await compareBoth();
    assert.equal(app.compareFilter, 'arcade');
    assert.equal(app.hash, `${linkOf(OLD_URL, NEW_URL)}&compare&filter=arcade`);
  });

  test('when only one can be read, it waits in the chooser for another', async () => {
    await openWith('/');
    await compareListed(MISSING_URL);
    assert.equal(app.view.comparison, null);
    assert.deepEqual(app.chooser.sources, ['new.json']);
    assert.match(app.errorMessage, /404/);
    assert.equal(app.hash, '#compare&filter=arcade');
  });

  test('what changes in the chooser while they are read leaves them there', async () => {
    await openWith('/', OLD_URL);
    await compareListed(OLD_URL);
    assert.deepEqual(app.chooser.places, ['− alpha (first) …', '+ alpha (second)', 'another']);
    await app.chooser.addUrl(ONE_URL);
    held.answer(OLD_URL);
    await app.settle();
    assert.equal(app.view.comparison, null);
    assert.deepEqual(app.chooser.places, ['A alpha (first)', 'B alpha (second)', 'C one', 'another']);
    assert.equal(app.chooser.canCompare, true);
    app.close();

    // Another in the place of one of them, too.
    await openWith('/', OLD_URL);
    await compareListed(OLD_URL);
    await app.chooser.remove(0);
    await app.chooser.addUrl(ONE_URL);
    held.answer(OLD_URL);
    await app.settle();
    assert.equal(app.view.comparison, null);
    assert.deepEqual(app.chooser.places, ['− alpha', '+ one', 'another']);
  });
});

describe('Combine, in Compare', () => {
  test('shows the compared databases in the inspector when it has none, and Compare keeps them', async () => {
    await openWith(`/${linkOf(OLD_URL, OTHER_URL)}&compare&filter=arcade`);
    const requests = requestsSince();
    const { arrivals } = app.state;
    await app.press('combineCompared');
    assert.equal(app.prompt?.kind, undefined);
    assert.equal(app.tool, 'inspect');
    assert.equal(app.view.heading, '2 combined databases');
    assert.equal(app.sharedFilter, 'arcade');
    assert.equal(app.hash, `${linkOf(OLD_URL, OTHER_URL)}&filter=arcade`);
    assert.equal(app.state.arrivals, arrivals + 1);
    await app.back();
    assert.equal(app.view.heading, '2 compared databases');
    assert.deepEqual(requests(), []);
  });

  test('asks when others are loaded: alone, or together with them', async () => {
    const compared = `${linkOf(OLD_URL, OTHER_URL)}&compare&filter=console`;
    for (const [answer, urls, filter] of [['replace', [OLD_URL, OTHER_URL], '&filter=console'], ['add', [ONE_URL, OLD_URL, OTHER_URL], '&filter.one=arcade']]) {
      await openWith(`/${linkOf(ONE_URL)}&filter=arcade`);
      await app.openLink(compared);
      await app.press('combineCompared');
      assert.equal(app.tool, 'compare');
      assert.deepEqual([app.prompt.kind, app.prompt.incomingCount, app.prompt.compared], ['loadMode', 2, true]);
      await app.cancelLoad();
      assert.equal(app.tool, 'compare');
      assert.equal(app.view.heading, '2 compared databases');

      await app.press('combineCompared');
      const { arrivals } = app.state;
      await app.answer('loadMode', answer);
      assert.equal(app.tool, 'inspect');
      assert.equal(app.view.heading, `${urls.length} combined databases`);
      assert.equal(app.state.arrivals, arrivals + 1);
      // The one that is loaded keeps its FILTER.
      assert.equal(app.hash, `${linkOf(...urls)}${filter}`);
      app.close();
    }
  });

  test('gives each database the own filter it had when the switch took it there, and no others', async () => {
    // One of them has a default, which its own filter goes before.
    const own = '&filter.one=beta&filter.other=arcade';
    for (const [answer, urls, filters] of [
      ['replace', [OLD_URL, OTHER_URL], '&filter.other=arcade'],
      ['add', [THREE_URL, OLD_URL, OTHER_URL], '&filter.other=arcade'],
    ]) {
      await openWith(`/${linkOf(OLD_URL, OTHER_URL, ONE_URL)}${own}`);
      await app.switchTo('compare');
      await app.press('compare.remove', 2);
      await app.openLink(linkOf(THREE_URL));
      await app.switchTo('compare');
      await app.press('combineCompared');
      await app.answer('loadMode', answer);
      assert.equal(app.hash, `${linkOf(...urls)}${filters}`);
      assert.deepEqual(app.state.combinedFilters.overrides, { other: 'arcade' });
      app.close();
    }
  });

  test('takes the place of what was wrong in the inspector, or being chosen there', async () => {
    await openWith(`/${linkOf(MISSING_URL)}`);
    assert.match(app.errorMessage, /404/);
    await app.openLink(`${linkOf(OLD_URL, OTHER_URL)}&compare`);
    await app.press('combineCompared');
    assert.equal(app.view.heading, '2 combined databases');
    assert.equal(app.errorMessage, '');
    app.close();

    await openWith(`/${linkOf(LIST_URL)}`);
    assert.equal(app.state.choicePickerOpen, true);
    await app.openLink(`${linkOf(OLD_URL, OTHER_URL)}&compare`);
    await app.press('combineCompared');
    assert.equal(app.view.heading, '2 combined databases');
    assert.equal(app.view.choice, null);
    assert.equal(app.state.choicePickerOpen, false);
  });

  test('to add them asks which stay of those that are loaded already', async () => {
    await openWith(`/${linkOf(NEW_URL, ONE_URL)}`);
    await app.openLink(`${linkOf(OLD_URL, OTHER_URL)}&compare`);
    await app.press('combineCompared');
    await app.combine();
    assert.equal(app.tool, 'inspect');
    assert.equal(app.prompt.kind, 'replaceLoaded');
    await app.replaceIt();
    assert.deepEqual(app.view.cards, ['alpha', 'one', 'other']);
    assert.equal(app.hash, linkOf(OLD_URL, ONE_URL, OTHER_URL));
  });

  test('two versions of a database cannot be combined', async () => {
    await openWith(`/${linkOf(OLD_URL, NEW_URL)}&compare`);
    await app.press('combineCompared');
    assert.equal(app.prompt, null);
    assert.equal(app.tool, 'compare');
    assert.equal(app.view.heading, '2 compared databases');
  });
});

describe('Clear', () => {
  test('in Compare, leaves nothing chosen, and the inspector as it was', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.switchTo('compare');
    await app.chooser.addUrl(NEW_URL);
    await app.typeCompareFilter('arcade');
    await app.chooser.compare();
    await app.clearDatabases();
    assert.equal(app.prompt.kind, 'clearDatabases');
    await app.answer('clearDatabases', false);
    assert.equal(app.view.heading, '2 compared databases');
    await clearShown();
    assert.deepEqual(app.pageLoads, []);
    assert.deepEqual(app.chooser.places, ['−', '+']);
    assert.equal(app.compareFilter, '');
    assert.equal(app.hash, '#compare');

    await app.switchTo('inspect');
    assert.equal(app.view.heading, 'alpha');
    assert.equal(app.hash, linkOf(OLD_URL));
    // Empty again, Compare starts with what is loaded, and Back opened the comparison before that.
    await app.back();
    assert.deepEqual(app.chooser.places, ['−', '+']);
    await app.back();
    assert.equal(app.view.heading, '2 compared databases');
    assert.equal(app.hash, `${linkOf(OLD_URL, NEW_URL)}&compare&filter=arcade`);
  });

  test('ends what Compare was reading', async () => {
    await openWith(`/${linkOf(OLD_URL, NEW_URL)}&compare`, ONE_URL);
    await app.press('compare.remove', 0);
    await app.chooser.addUrl(ONE_URL);
    await clearShown();
    held.answer(ONE_URL);
    await app.settle();
    assert.deepEqual(app.chooser.places, ['−', '+']);
    assert.equal(app.hash, '#compare');

    // The databases of a link, too.
    held.hold(TWO_URL);
    await app.openLink(`${linkOf(NEW_URL, TWO_URL)}&compare`);
    assert.equal(app.state.compare.loadingMessage, 'Fetching 2 databases...');
    await clearShown();
    assert.equal(app.state.compare.loadingMessage, '');
    held.answer(TWO_URL);
    await app.settle();
    assert.deepEqual(app.chooser.places, ['−', '+']);
    assert.equal(app.hash, '#compare');
  });

  test('in the inspector, loads the start page, unless Compare would lose what it has of its own', async () => {
    await openWith(`/${linkOf(OLD_URL)}`);
    await app.switchTo('compare');
    await app.switchTo('inspect');
    await clearShown();
    // Compare has only what the switch took there.
    assert.equal(app.pageLoads.length, 1);
    app.close();

    await openWith(`/${linkOf(OLD_URL, NEW_URL)}&compare`, THREE_URL);
    await app.openLink(linkOf(OTHER_URL, ONE_URL));
    await app.addFiles(file('two.json', TWO));
    await app.fetch(THREE_URL);
    assert.equal(app.state.addingMessage, `Fetching ${THREE_URL}...`);
    const { arrivals } = app.state;
    await clearShown();
    assert.equal(app.state.arrivals, arrivals + 1);
    assert.deepEqual(app.pageLoads, []);
    assert.equal(app.view.heading, null);
    assert.equal(app.hash, '');
    assert.equal(app.databaseUrl, '');
    assert.equal(app.state.addingMessage, '');
    assert.deepEqual(app.uploads.rows, []);
    held.answer(THREE_URL);
    await app.settle();
    assert.equal(app.prompt, null);
    assert.equal(app.view.heading, null);
    await app.switchTo('compare');
    assert.equal(app.view.heading, '2 compared databases');

    // What opens next has its own default FILTER.
    await app.switchTo('inspect');
    await app.fetch(OTHER_URL);
    assert.equal(app.filter, '!console');
    assert.equal(app.hash, linkOf(OTHER_URL));
    // Back opens what was cleared.
    await app.back();
    await app.back();
    await app.back();
    assert.equal(app.view.heading, null);
    await app.back();
    assert.equal(app.view.heading, '2 combined databases');
  });
});
