import assert from 'node:assert/strict';
import test from 'node:test';

import {
  mergeRuntimeDatabaseCatalogEntries,
  parseMultiDatabasesCatalog,
} from '../../src/lib/database.js';
import {
  findCatalogDatabaseUrl,
  listCatalogVersions,
  mergeCatalogEntries,
  mergeCustomCatalogEntries,
} from '../../src/lib/catalog.js';

const EXISTING_DATABASE_URL =
  'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/db/existing-db/db.json';
const NEW_DATABASE_URL =
  'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/db/new-db/db.json.zip';

test('MultiDatabases catalog entries come from README Inspect links', () => {
  const entries = parseMultiDatabasesCatalog(`
| Database | What it installs | Links |
| --- | --- | --- |
| [Existing title](existing-db/) | Existing database | [Inspect](${buildInspectUrl(EXISTING_DATABASE_URL)}) |
| [New title](new-db/) | New database | [Inspect](${buildInspectUrl(NEW_DATABASE_URL)}) |
| [Not inspectable](missing/) | Missing query parameter | [Inspect](https://example.com/) |
  `);

  assert.deepEqual(
    entries.map(({ key, ...entry }) => entry),
    [
      {
        dbId: 'MultiDatabases/existing-db',
        dbIdApproximate: true,
        dbUrl: EXISTING_DATABASE_URL,
        title: 'Existing title',
      },
      {
        dbId: 'MultiDatabases/new-db',
        dbIdApproximate: true,
        dbUrl: NEW_DATABASE_URL,
        title: 'New title',
      },
    ],
  );
  assert.ok(entries.every((entry) => entry.key.startsWith('multidatabases:')));
});

test('MultiDatabases Inspect links can name their database after the # too', () => {
  const entries = parseMultiDatabasesCatalog(`
| [Existing title](existing-db/) | Existing database | [Inspect](https://theypsilon.github.io/DB-Inspector_MiSTer/#db=${EXISTING_DATABASE_URL}) |
| [Combined](combined/) | Two databases | [Inspect](https://theypsilon.github.io/DB-Inspector_MiSTer/#db=${EXISTING_DATABASE_URL}&db=${NEW_DATABASE_URL}) |
| [New title](new-db/) | New database | [Inspect](${buildInspectUrl(NEW_DATABASE_URL)}) |
  `);

  assert.deepEqual(
    entries.map(({ dbUrl, title }) => ({ dbUrl, title })),
    [
      { dbUrl: EXISTING_DATABASE_URL, title: 'Existing title' },
      { dbUrl: NEW_DATABASE_URL, title: 'New title' },
    ],
  );
});

test('Update_All entries win URL collisions and only new MultiDatabases entries are appended', () => {
  const updateAllEntry = {
    key: 'UPDATE_ALL_EXISTING',
    dbId: 'authoritative/existing-db',
    dbUrl: EXISTING_DATABASE_URL,
    title: 'Authoritative title',
  };
  const multiDatabasesEntries = parseMultiDatabasesCatalog(`
| Database | What it installs | Links |
| --- | --- | --- |
| [README title](existing-db/) | Existing database | [Inspect](${buildInspectUrl(EXISTING_DATABASE_URL)}) |
| [New title](new-db/) | New database | [Inspect](${buildInspectUrl(NEW_DATABASE_URL)}) |
  `);

  const mergedEntries = mergeRuntimeDatabaseCatalogEntries(
    [updateAllEntry],
    multiDatabasesEntries,
  );

  assert.equal(mergedEntries.length, 2);
  assert.strictEqual(mergedEntries[0], updateAllEntry);
  assert.deepEqual(
    mergedEntries.map((entry) => ({
      dbId: entry.dbId,
      title: entry.title,
      approximate: Boolean(entry.dbIdApproximate),
    })),
    [
      {
        dbId: 'authoritative/existing-db',
        title: 'Authoritative title',
        approximate: false,
      },
      {
        dbId: 'MultiDatabases/new-db',
        title: 'New title',
        approximate: true,
      },
    ],
  );
});

test('a definitive session override keeps the runtime entry position', () => {
  const databaseUrl =
    'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/db/readme-only/db.json';
  const runtimeEntries = [
    {
      key: 'first',
      dbId: 'first',
      dbUrl: 'https://example.com/first.json',
      title: 'First',
    },
    {
      key: 'approximate',
      dbId: 'MultiDatabases/readme-only',
      dbIdApproximate: true,
      dbUrl: databaseUrl,
      title: 'README Exclusive',
    },
    {
      key: 'last',
      dbId: 'last',
      dbUrl: 'https://example.com/last.json',
      title: 'Last',
    },
  ];
  const definitiveEntry = {
    key: 'definitive',
    dbId: 'definitive/readme-only',
    dbIdApproximate: false,
    dbUrl: databaseUrl,
    title: 'Loaded title',
  };

  const mergedEntries = mergeCatalogEntries([definitiveEntry], runtimeEntries);

  assert.deepEqual(
    mergedEntries.map(({ key, dbId, title, dbIdApproximate }) => ({
      key,
      dbId,
      title,
      approximate: Boolean(dbIdApproximate),
    })),
    [
      { key: 'first', dbId: 'first', title: 'First', approximate: false },
      {
        key: 'definitive',
        dbId: 'definitive/readme-only',
        title: 'README Exclusive',
        approximate: false,
      },
      { key: 'last', dbId: 'last', title: 'Last', approximate: false },
    ],
  );
});

// Runtime catalog with two forks that share a db_id, as in Update_All's databases.py.
const RUNTIME_ENTRIES = [
  { key: 'primary', dbId: 'distribution_mister', dbUrl: 'https://example.com/primary.json', title: 'Primary Distribution' },
  { key: 'alternate', dbId: 'distribution_mister', dbUrl: 'https://example.com/alias-alternate.json', title: 'Alternate Distribution' },
  { key: 'other', dbId: 'other_db', dbUrl: 'https://example.com/other.json', title: 'Other Database' },
];

const summarize = (entries) => entries.map(({ key, title }) => `${key}: ${title}`);

test('a custom entry replaces the runtime entry with the same URL, even when forks share its db_id', () => {
  const customEntry = {
    key: 'custom-alternate',
    dbId: 'distribution_mister',
    dbUrl: 'HTTPS://Example.com/alias-alternate.json ',
    title: 'example.com / alias-alternate.json',
  };

  const mergedEntries = mergeCatalogEntries([customEntry], RUNTIME_ENTRIES);

  assert.deepEqual(summarize(mergedEntries), [
    'primary: Primary Distribution',
    'custom-alternate: Alternate Distribution',
    'other: Other Database',
  ]);
});

test('a custom entry with a new URL and a db_id shared by forks is added next to them', () => {
  const customEntry = {
    key: 'custom',
    dbId: 'distribution_mister',
    dbUrl: 'https://example.com/custom.json',
    title: 'example.com / custom.json',
  };

  const mergedEntries = mergeCatalogEntries([customEntry], RUNTIME_ENTRIES);

  assert.deepEqual(summarize(mergedEntries), [
    'custom: example.com / custom.json',
    'primary: Primary Distribution',
    'alternate: Alternate Distribution',
    'other: Other Database',
  ]);
});

test('a custom entry with a new URL replaces the runtime entry whose db_id is unique', () => {
  const customEntry = {
    key: 'custom-other',
    dbId: ' OTHER_DB ',
    dbUrl: 'https://mirror.example.com/other.json',
    title: 'mirror.example.com / other.json',
  };

  const mergedEntries = mergeCatalogEntries([customEntry], RUNTIME_ENTRIES);

  assert.deepEqual(summarize(mergedEntries), [
    'primary: Primary Distribution',
    'alternate: Alternate Distribution',
    'custom-other: Other Database',
  ]);
  assert.deepEqual(mergedEntries[2].matchDbUrls, [
    'https://mirror.example.com/other.json',
    'https://example.com/other.json',
  ]);
});

test('reloading a session entry updates it in place of adding a duplicate', () => {
  const firstLoad = { key: 'first', dbId: 'custom_db', dbUrl: 'https://example.com/custom.json', title: 'First title' };
  const reload = { key: 'reload', dbId: 'custom_db', dbUrl: 'https://example.com/custom.json', title: 'New title' };
  const unrelated = { key: 'unrelated', dbId: 'unrelated_db', dbUrl: 'https://example.com/unrelated.json', title: 'Unrelated' };

  const sessionEntries = mergeCustomCatalogEntries([reload], [unrelated, firstLoad]);

  assert.deepEqual(summarize(sessionEntries), ['reload: New title', 'unrelated: Unrelated']);
});

test('each version of a database opened in the session has an entry of its own, beside the catalog’s', () => {
  const opened = (name, dbId = 'other_db') => ({ key: name, dbId, dbUrl: `https://example.com/${name}.json`, title: `example.com / ${name}.json` });
  const openAll = (...entries) => entries.reduce((session, entry) => mergeCustomCatalogEntries([entry], session), []);
  const urls = (entries) => entries.map(({ dbUrl, title }) => `${title}: ${dbUrl}`);
  const own = ({ title, dbUrl }) => `${title}: ${dbUrl}`;
  const runtime = RUNTIME_ENTRIES.map(own);

  // Each opens what its title says, the last one opened first, whatever the letter case of their db_id.
  const [older, newer] = [opened('older'), opened('newer', 'Other_DB')];
  assert.deepEqual(urls(openAll(older, newer)), [own(newer), own(older)]);
  assert.deepEqual(urls(mergeCatalogEntries(openAll(older, newer), RUNTIME_ENTRIES)), [own(newer), own(older), ...runtime]);
  // One of them opened again is still one entry.
  assert.deepEqual(urls(openAll(older, newer, older)), [own(older), own(newer)]);

  // Another version does not take the place of one opened from the catalog, forks or not.
  const [primary, , other] = RUNTIME_ENTRIES;
  for (const [known, version] of [[other, older], [primary, opened('version', 'distribution_mister')]]) {
    const session = openAll({ ...known, key: 'opened', title: 'example.com / its own' }, version);
    assert.deepEqual(urls(mergeCatalogEntries(session, RUNTIME_ENTRIES)), [own(version), ...runtime]);
  }
});

test('a file uploaded again updates its entry, and another file has one of its own', () => {
  const upload = (key, name, dbId = 'mine') => ({ key, dbId, dbUrl: `blob:https://example.com/${key}`, title: `Uploaded: ${name}` });
  const first = upload('1', 'db.json');
  const again = (entry) => mergeCustomCatalogEntries([entry], [first]);

  assert.deepEqual(again(upload('2', 'db.json', 'MINE')).map(({ dbUrl, matchDbUrls }) => [dbUrl, matchDbUrls]), [
    ['blob:https://example.com/2', ['blob:https://example.com/2', 'blob:https://example.com/1']],
  ]);
  for (const another of [
    upload('2', 'older.json'),
    upload('2', 'db.json', 'another'),
    { ...upload('2', 'db.json'), dbUrl: 'https://example.com/db.json' },
  ]) {
    assert.deepEqual(again(another), [another, first]);
  }
});

test('a db_id finds the first catalog database with it, ignoring letter case', () => {
  const entries = [
    ...RUNTIME_ENTRIES,
    { key: 'readme', dbId: 'MultiDatabases/readme-only', dbIdApproximate: true, dbUrl: 'https://example.com/readme-only.json', title: 'README' },
  ];

  assert.equal(findCatalogDatabaseUrl(entries, 'distribution_mister'), 'https://example.com/primary.json');
  assert.equal(findCatalogDatabaseUrl(entries, ' Other_DB '), 'https://example.com/other.json');
  assert.equal(findCatalogDatabaseUrl(entries, 'multidatabases/README-ONLY'), 'https://example.com/readme-only.json');
  assert.equal(findCatalogDatabaseUrl(entries, 'missing_db'), '');
  assert.equal(findCatalogDatabaseUrl(entries, ''), '');
  assert.equal(findCatalogDatabaseUrl([], 'other_db'), '');
});

function buildInspectUrl(databaseUrl) {
  return `https://theypsilon.github.io/DB-Inspector_MiSTer/?database-url=${encodeURIComponent(databaseUrl)}`;
}

test('the catalog to choose versions from lists each opened database by its own URL, and all of the catalog’s', () => {
  const custom = (dbId, dbUrl, extra = {}) => ({
    key: `custom:${dbId}:${dbUrl}`,
    dbId,
    dbIdApproximate: false,
    dbUrl,
    matchDbUrls: [dbUrl],
    title: `from ${dbUrl}`,
    ...extra,
  });
  const list = (customEntries) => listCatalogVersions(customEntries, RUNTIME_ENTRIES);
  assert.deepEqual(list([]), RUNTIME_ENTRIES);

  // Another version of a database of the catalog, whose place and title it takes in the page's catalog. Its
  // URL led to the catalog's one, which is still listed for itself.
  const [runtimeOther] = RUNTIME_ENTRIES.filter(({ key }) => key === 'other');
  const old = custom('other_db', 'https://example.com/old.json', { matchDbUrls: ['https://example.com/old.json', runtimeOther.dbUrl] });
  assert.deepEqual(mergeCatalogEntries([old], RUNTIME_ENTRIES).map(({ dbUrl }) => dbUrl).includes(runtimeOther.dbUrl), false);
  assert.deepEqual(list([old]), [{ ...old, matchDbUrls: [] }, ...RUNTIME_ENTRIES]);

  // One opened from the catalog gives its entry the real db_id, and nothing else.
  const opened = custom('real_id', runtimeOther.dbUrl.toUpperCase());
  const approximate = RUNTIME_ENTRIES.map((entry) => (entry === runtimeOther ? { ...entry, dbId: 'guess', dbIdApproximate: true } : entry));
  assert.deepEqual(
    listCatalogVersions([opened], approximate),
    RUNTIME_ENTRIES.map((entry) => (entry === runtimeOther ? { ...entry, dbId: 'real_id', dbIdApproximate: false } : entry)),
  );
});
