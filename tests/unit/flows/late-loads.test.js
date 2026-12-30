import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import { file, holdBack, openApp } from '../support/app.js';

// What was opened last decides what the page shows: what was opened before it, and arrives later,
// changes nothing.

const urlOf = (name) => `https://example.com/late/${name}`;
const SLOW_URL = urlOf('slow.json');
const FAST_URL = urlOf('fast.json');
const THIRD_URL = urlOf('third.json');
const MISSING_URL = urlOf('missing.json');
// Another version of the third one.
const FORK_URL = urlOf('fork.json');
// Lists: of the slow database alone, of the fast one and the fork, and of ten.
const SLOW_LIST_URL = urlOf('slow.ini');
const FORK_LIST_URL = urlOf('fork.ini');
const LONG_LIST_URL = urlOf('long.ini');
const TEN_URLS = Array.from({ length: 10 }, (_, index) => urlOf(`${index}.json`));

const database = (dbId, options = {}) => ({
  db_id: dbId,
  v: 1,
  timestamp: 1710000000,
  base_files_url: 'https://example.com/files/',
  files: { [`${dbId}/a.rbf`]: { hash: 'a', size: 1, tags: ['arcade'] } },
  folders: { [dbId]: {} },
  ...options,
});
const list = (urls) => ({
  contentType: 'text/plain',
  body: urls.map((url) => `[${url.match(/(\w+)\.json$/)[1]}]\ndb_url=${url}\n`).join('\n'),
});

const RUNTIME_CATALOG_URL =
  'https://raw.githubusercontent.com/theypsilon/Update_All_MiSTer/master/src/update_all/databases.py';
const MULTIDATABASES_CATALOG_URL = 'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/main/README.md';

const ROUTES = {
  ...Object.fromEntries([SLOW_URL, FAST_URL, THIRD_URL, ...TEN_URLS].map((url) => [url, { body: database(url.match(/(\w+)\.json$/)[1]) }])),
  [FORK_URL]: { body: database('third', { timestamp: 1720000000 }) },
  [MISSING_URL]: { status: 404, contentType: 'text/plain', body: 'missing' },
  [SLOW_LIST_URL]: list([SLOW_URL]),
  [FORK_LIST_URL]: list([FAST_URL, FORK_URL]),
  [LONG_LIST_URL]: list(TEN_URLS),
  [RUNTIME_CATALOG_URL]: {
    contentType: 'text/plain',
    body: ['slow', 'fast', 'third'].map((dbId) => `self.${dbId} = Database(db_id='${dbId}', db_url='${urlOf(`${dbId}.json`)}', title='The ${dbId} one')`).join('\n'),
  },
  [MULTIDATABASES_CATALOG_URL]: { contentType: 'text/plain', body: `| [Third](third/) | More | [Inspect](https://theypsilon.github.io/DB-Inspector_MiSTer/#db=${THIRD_URL}) |` },
};

let app;
let held;
afterEach(() => app?.close());

// Opens the page at `path`, with the answers of `urls` held back.
async function openWith(path, ...urls) {
  held = holdBack(ROUTES, ...urls);
  app = await openApp(path, { routes: held.routes });
}

// The page stays exactly as it is, its messages and its link included, while `arrive` brings what was
// waiting, and nothing more is requested because of it.
async function staysWhile(arrive) {
  const { state, hash, historyLength } = app;
  const requested = app.browser.requests.length;
  await arrive();
  await app.settle();
  assert.equal(app.state, state);
  assert.equal(app.hash, hash);
  assert.equal(app.historyLength, historyLength);
  assert.equal(app.browser.requests.length, requested);
}

// Holds back the content of a file until the returned function is called. The Upload card has read it by
// then, by slices.
function holdFile(slow) {
  const { promise, resolve } = Promise.withResolvers();
  slow.arrayBuffer = () => promise.then(() => File.prototype.arrayBuffer.call(slow));
  return resolve;
}

// Chooses databases of the catalog by the names in their titles.
function chooseInCatalog(...names) {
  const catalog = app.openCatalog();
  names.forEach((name) => catalog.click(`The ${name} one (${name})`));
  return catalog;
}

describe('a link', () => {
  test('opened while the one before it loads stays, with its address, when that one arrives', async () => {
    await openWith(`/#db=${SLOW_URL}`, SLOW_URL);
    assert.equal(app.state.loadingMessage, `Fetching ${SLOW_URL}...`);
    await app.openLink(`#db=${FAST_URL}`);
    assert.equal(app.view.heading, 'fast');
    assert.equal(app.state.loadingMessage, '');
    await staysWhile(() => held.answer(SLOW_URL));
    assert.equal(app.view.heading, 'fast');
    assert.equal(app.databaseUrl, FAST_URL);

    // Back to it, it loads again, and stays when it is the last one opened.
    held.hold(FAST_URL);
    await app.openLink(`#db=${FAST_URL}`);
    await app.back();
    await app.back();
    assert.equal(app.view.heading, 'slow');
    await staysWhile(() => held.answer(FAST_URL));
    assert.equal(app.hash, `#db=${SLOW_URL}`);
  });

  test('left with Back or Forward while it loads does not show', async () => {
    await openWith(`/#db=${FAST_URL}`);
    await app.openLink(`#db=${SLOW_URL}`);
    await app.back();
    held.hold(SLOW_URL);
    await app.forward();
    assert.equal(app.state.loadingMessage, `Fetching ${SLOW_URL}...`);
    await app.back();
    assert.equal(app.view.heading, 'fast');
    await staysWhile(() => held.answer(SLOW_URL));

    held.hold(FAST_URL);
    await app.openLink(`#db=${FAST_URL}`);
    await app.openLink(`#db=${SLOW_URL}`);
    await app.back();
    await app.forward();
    assert.equal(app.view.heading, 'slow');
    await staysWhile(() => held.answer(FAST_URL));
  });

  test('says it is loading until its own database arrives', async () => {
    await openWith(`/#db=${SLOW_URL}`, SLOW_URL, FAST_URL);
    await app.openLink(`#db=${FAST_URL}`);
    assert.equal(app.state.loadingMessage, `Fetching ${FAST_URL}...`);
    await staysWhile(() => held.answer(SLOW_URL));
    held.answer(FAST_URL);
    await app.settle();
    assert.equal(app.view.heading, 'fast');
    assert.equal(app.state.loadingMessage, '');
  });

  test('that fails late says nothing', async () => {
    await openWith(`/#db=${MISSING_URL}`, MISSING_URL);
    await app.openLink(`#db=${FAST_URL}`);
    await staysWhile(() => held.answer(MISSING_URL));
    assert.equal(app.errorMessage, '');
  });

  test('to the start page ends what was loading, and its message', async () => {
    await openWith('/');
    held.hold(SLOW_URL);
    await app.openLink(`#db=${SLOW_URL}`);
    await app.back();
    assert.equal(app.state.loadingMessage, '');
    assert.equal(app.databaseUrl, '');
    await staysWhile(() => held.answer(SLOW_URL));
    assert.equal(app.view.heading, null);

    // A database fetched from the start page, too: Back leaves it.
    held.hold(SLOW_URL);
    await app.openLink('#detailed');
    await app.fetch(SLOW_URL);
    await app.back();
    assert.equal(app.state.loadingMessage, '');
    await staysWhile(() => held.answer(SLOW_URL));
    assert.equal(app.view.heading, null);
  });

  test('with several databases, combined or compared, gives way as well, and is not replaced either', async () => {
    for (const several of [`#db=${SLOW_URL}&db=${THIRD_URL}`, `#db=${SLOW_URL}&db=${THIRD_URL}&compare`]) {
      await openWith(`/${several}`, SLOW_URL);
      assert.equal(app.state.loadingMessage, 'Fetching 2 databases...');
      await app.openLink(`#db=${FAST_URL}`);
      await staysWhile(() => held.answer(SLOW_URL));
      assert.equal(app.view.heading, 'fast');

      held.hold(FAST_URL);
      await app.openLink(`#db=${FAST_URL}`);
      await app.openLink(several);
      assert.equal(app.state.databases.length, 2);
      await staysWhile(() => held.answer(FAST_URL));
      app.close();
    }
  });

  test('to a list with one database opens it, and gives way while either loads', async () => {
    for (const url of [SLOW_LIST_URL, SLOW_URL]) {
      await openWith(`/#db=${SLOW_LIST_URL}`, url);
      assert.equal(app.state.loadingMessage, `Fetching ${url}...`);
      await app.openLink(`#db=${FAST_URL}`);
      await staysWhile(() => held.answer(url));
      app.close();
    }

    // With the Compare dialog, once its database is there.
    await openWith(`/#db=${SLOW_LIST_URL}&compare`, SLOW_URL);
    assert.equal(app.compareDialog, null);
    held.answer(SLOW_URL);
    await app.settle();
    assert.deepEqual(app.compareDialog.places, ['− slow', '+']);
  });

  test('that names a database of the catalog opens it once, whatever was opened while the catalog loaded', async () => {
    const fetched = (url) => app.browser.requests.filter((request) => request.url === url).length;
    // Two links waited for the catalog, and the last one again.
    await openWith('/#db=slow', RUNTIME_CATALOG_URL);
    await app.openLink('#db=fast');
    assert.equal(app.state.loadingMessage, 'Finding fast in the catalog...');
    await app.back();
    await app.forward();
    held.answer(RUNTIME_CATALOG_URL);
    await app.settle();
    assert.equal(app.view.heading, 'fast');
    assert.equal(app.state.loadingMessage, '');
    assert.deepEqual([SLOW_URL, FAST_URL].map(fetched), [0, 1]);
    app.close();

    // The loaded database stays until then. What was being read to add to it is over with it.
    await openWith(`/#db=${THIRD_URL}`, RUNTIME_CATALOG_URL, SLOW_URL);
    await app.openLink('#db=fast');
    assert.equal(app.view.heading, 'third');
    await app.fetch(SLOW_URL);
    assert.equal(app.state.addingMessage, `Fetching ${SLOW_URL}...`);
    held.answer(RUNTIME_CATALOG_URL);
    await app.settle();
    assert.equal(app.view.heading, 'fast');
    assert.equal(app.state.addingMessage, '');
    await staysWhile(() => held.answer(SLOW_URL));
    assert.equal(app.prompt, null);
    app.close();

    // What was added to it before the catalog arrived stays, and so does its link.
    await openWith(`/#db=${THIRD_URL}`, RUNTIME_CATALOG_URL);
    await app.openLink('#db=slow');
    await app.fetch(FAST_URL);
    await app.combine();
    held.answer(RUNTIME_CATALOG_URL);
    await app.settle();
    assert.equal(app.view.heading, '2 combined databases');
    assert.equal(app.hash, `#db=${THIRD_URL}&db=${FAST_URL}`);
    assert.equal(app.state.loadingMessage, '');
    assert.equal(fetched(SLOW_URL), 0);
  });

  test('closes the question that was waiting, with the message under it', async () => {
    await openWith(`/#db=${SLOW_URL}`);
    await app.openLink(`#db=${THIRD_URL}`);
    await app.fetch(FAST_URL);
    assert.equal(app.prompt.kind, 'loadMode');
    await app.back();
    assert.equal(app.prompt, null);
    assert.equal(app.view.heading, 'slow');

    // Two databases added together, one of which is another version of the loaded one.
    await app.forward();
    await app.fetch(FORK_LIST_URL);
    await app.openChoice().open();
    await app.combine();
    assert.equal(app.prompt.kind, 'replaceLoaded');
    assert.equal(app.state.addingMessage, 'Fetching 2 databases... 2 of 2 done.');
    await app.back();
    assert.equal(app.prompt, null);
    assert.equal(app.state.addingMessage, '');
    assert.equal(app.view.heading, 'slow');
    // Its answer would come too late.
    await staysWhile(() => app.model.answerPrompt(new Set(['third'])));
  });
});

describe('while a link loads', () => {
  const uploads = () => [file('mine.json', database('mine')), file('yours.json', database('yours'))];
  // What can be opened on the page, which shows nothing yet, and what the page shows then.
  const ways = {
    'a database fetched by its URL': [() => app.fetch(FAST_URL), 'fast'],
    'a list of databases': [() => app.fetch(FORK_LIST_URL), null],
    'a file': [() => app.upload(uploads()[0]), 'mine'],
    'the databases found in files, to choose from': [() => app.upload(...uploads()), null],
    'files, to compare': [() => app.addFiles(...uploads()).then(() => app.press('compareUploads')), '2 compared databases'],
    'a database of the catalog': [() => chooseInCatalog('fast').open(), 'fast'],
    'several of the catalog': [() => chooseInCatalog('fast', 'third').open(), '2 combined databases'],
    'several of the catalog, to compare': [() => chooseInCatalog('fast', 'third').compare(), '2 compared databases'],
    'databases to compare, chosen in the dialog': [
      async () => {
        await app.press('openCompareDialog');
        await app.compareDialog.addUrl(FAST_URL);
        await app.compareDialog.addUrl(THIRD_URL);
        await app.compareDialog.compare();
      },
      '2 compared databases',
    ],
  };
  for (const [what, [open, heading]] of Object.entries(ways)) {
    test(`${what} can be opened, and stays when the link's arrives`, async () => {
      await openWith(`/#db=${SLOW_URL}`, SLOW_URL);
      await open();
      assert.equal(app.view.heading, heading);
      assert.equal(app.state.choicePickerOpen, heading === null);
      assert.equal(app.state.loadingMessage, '');
      assert.ok(!app.hash.includes(SLOW_URL));
      await staysWhile(() => held.answer(SLOW_URL));
    });
  }

  test("an uploaded database can be opened again from the catalog, and stays when the link's arrives", async () => {
    await openWith('/');
    await app.upload(uploads()[0]);
    held.hold(SLOW_URL);
    await app.openLink(`#db=${SLOW_URL}`);
    assert.equal(app.state.loadingMessage, `Fetching ${SLOW_URL}...`);
    const catalog = app.openCatalog();
    catalog.click(catalog.names.find((name) => name.includes('mine.json')));
    await catalog.open();
    assert.equal(app.view.heading, 'mine');
    assert.equal(app.state.loadingMessage, '');
    await staysWhile(() => held.answer(SLOW_URL));
  });

  test('Fetch without a URL ends nothing', async () => {
    await openWith(`/#db=${SLOW_URL}`, SLOW_URL);
    await app.fetch(' ');
    assert.equal(app.errorMessage, 'Enter a URL first.');
    assert.equal(app.state.loadingMessage, `Fetching ${SLOW_URL}...`);
    held.answer(SLOW_URL);
    await app.settle();
    assert.equal(app.view.heading, 'slow');
  });
});

describe('a link ends', () => {
  let readFile;
  const uploadSlowly = async () => {
    const slow = file('mine.json', database('mine'));
    readFile = holdFile(slow);
    await app.upload(slow);
  };
  const uploadAgainSlowly = async () => {
    const slow = file('mine.json', database('mine'));
    await app.upload(slow);
    readFile = holdFile(slow);
    const catalog = app.openCatalog();
    catalog.click(catalog.names.find((name) => name.includes('mine.json')));
    await catalog.open();
  };
  const arrives = () => held.answer(SLOW_URL);
  const isRead = () => readFile();
  // What can be on its way, with nothing loaded or in place of the third database, and how it arrives.
  const loads = {
    'a database fetched by its URL': ['', () => app.fetch(SLOW_URL), arrives],
    'one of the catalog': ['', () => chooseInCatalog('slow').open(), arrives],
    'several of the catalog': ['', () => chooseInCatalog('slow', 'fast').open(), arrives],
    'several of the catalog, to compare': ['', () => chooseInCatalog('slow', 'fast').compare(), arrives],
    'a file': ['', uploadSlowly, isRead],
    'an uploaded database, opened again from the catalog': ['', uploadAgainSlowly, isRead],
    'one that asks, once it is read, whether to combine it': ['third', () => app.fetch(SLOW_URL), arrives],
    'a file that asks the same': ['third', uploadSlowly, isRead],
    'one combined with what is loaded': ['third', () => chooseInCatalog('slow').open().then(app.combine), arrives],
    'one compared with what is loaded': ['third', () => chooseInCatalog('slow').open().then(() => app.compare()), arrives],
    'one opened in place of what is loaded': ['third', () => chooseInCatalog('slow').open().then(app.loadAlone), arrives],
    'several combined with what is loaded': ['third', () => chooseInCatalog('slow', 'fast').open().then(app.combine), arrives],
    'several compared with what is loaded': ['third', () => chooseInCatalog('slow', 'fast').open().then(() => app.compare()), arrives],
    'the one database of a list, combined': ['third', () => app.fetch(SLOW_LIST_URL).then(app.combine), arrives],
    'the one database of a list, in place of what is loaded': ['third', () => app.fetch(SLOW_LIST_URL).then(app.loadAlone), arrives],
    'the only one chosen from a list': [
      'third',
      async () => {
        await app.fetch(LONG_LIST_URL);
        held.hold(TEN_URLS[0]);
        const picker = app.openChoice();
        picker.toggleAll();
        picker.check('0');
        await picker.open();
        await app.combine();
      },
      () => held.answer(TEN_URLS[0]),
    ],
  };
  for (const [what, [loaded, open, arrive]] of Object.entries(loads)) {
    test(`the load of ${what}`, async () => {
      await openWith(loaded ? `/#db=${urlOf(`${loaded}.json`)}` : '/', SLOW_URL);
      await open();
      assert.notEqual(app.state.loadingMessage + app.state.addingMessage, '');
      await app.openLink(`#db=${FAST_URL}`);
      assert.equal(app.view.heading, 'fast');
      assert.equal(app.state.loadingMessage + app.state.addingMessage, '');
      await staysWhile(arrive);
      assert.equal(app.prompt, null);
    });
  }

  test('the reading of a list, whose other databases are not requested', async () => {
    await openWith('/', ...TEN_URLS);
    await app.fetch(LONG_LIST_URL);
    await app.openChoice().open();
    const requested = () => app.browser.requests.filter(({ url }) => TEN_URLS.includes(url)).length;
    assert.equal(requested(), 6);
    held.answer(TEN_URLS[0]);
    await app.settle();
    assert.equal(app.state.loadingMessage, 'Fetching 10 databases... 1 of 10 done.');
    assert.equal(requested(), 7);

    await app.openLink(`#db=${FAST_URL}`);
    await staysWhile(() => TEN_URLS.forEach(held.answer));
    assert.equal(requested(), 7);
  });

  test('the FILTER kept for what was loading: the link brings its own, or its database its default', async () => {
    await openWith(`/#db=${THIRD_URL}`, SLOW_URL);
    for (const [filter, expected] of [['&filter=console', 'console'], ['', '']]) {
      await app.typeFilter('arcade');
      await chooseInCatalog('slow').open();
      await app.loadAlone();
      await app.openLink(`#db=${FAST_URL}${filter}`);
      await app.pause();
      assert.equal(app.view.heading, 'fast');
      assert.equal(app.filter, expected);
      assert.equal(app.hash, `#db=${FAST_URL}${filter}`);
    }
  });
});

test('a database opened in place of the loaded one ends what was being added to it', async () => {
  const ways = [() => app.fetch(FAST_URL), () => app.upload(file('fast.json', database('fast')))];
  for (const open of ways) {
    await openWith(`/#db=${THIRD_URL}`, SLOW_URL);
    await chooseInCatalog('slow').open();
    await app.combine();
    assert.equal(app.state.addingMessage, `Fetching ${SLOW_URL}...`);
    await open();
    await app.loadAlone();
    assert.equal(app.view.heading, 'fast');
    assert.equal(app.state.addingMessage, '');
    await staysWhile(() => held.answer(SLOW_URL));
    app.close();
  }
});

test('databases added to the loaded one at the same time all stay, in the order they arrive', async () => {
  await openWith(`/#db=${THIRD_URL}`, SLOW_URL, FAST_URL);
  for (const name of ['slow', 'fast']) {
    await chooseInCatalog(name).open();
    await app.combine();
  }
  held.answer(FAST_URL);
  await app.settle();
  held.answer(SLOW_URL);
  await app.settle();
  assert.deepEqual(app.view.cards, ['third', 'fast', 'slow']);
  assert.equal(app.state.addingMessage, '');
});
