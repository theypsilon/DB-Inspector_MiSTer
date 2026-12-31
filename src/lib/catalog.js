import { normalizeComparableUrl } from './database.js';

/** @import { CatalogEntry, DatabaseSource, Inspection, LoadedDatabase, LoadedList, LoadedSource } from './database.js' */

/** What the catalog can take databases from. @typedef {LoadedDatabase | Pick<LoadedList, 'kind' | 'entries'>} CatalogSource */
/**
 * Something that was read, as far as where it was read from goes.
 * @typedef {LoadedDatabase | { kind: 'ini' | 'uploads', source: Partial<DatabaseSource> }} ReadSource
 */

// Session catalog entries: custom databases loaded by URL or upload, merged over the runtime
// catalog. Each opens what it was loaded from, so two versions of a database are two entries. Custom
// entries replace runtime ones by exact URL match first, and by db_id only when a single entry of
// each has it, so the versions and the forks that share a db_id stay visible.

/** @param {ReadSource} loadedSource */
export function getLoadedSourceUrl(loadedSource) {
  if (loadedSource.kind === 'database') {
    return loadedSource.inspection.source.sourceUrl || loadedSource.inspection.source.sourceLabel;
  }

  return loadedSource.source.sourceUrl || loadedSource.source.sourceLabel;
}

/**
 * The URLs a loaded source was reached through, to detect lists that link back to themselves.
 * @param {Iterable<string>} visitedUrls
 * @param {string | undefined} requestedUrl
 * @param {ReadSource} loadedSource
 * @returns {Set<string>}
 */
export function addVisitedUrls(visitedUrls, requestedUrl, loadedSource) {
  return new Set(
    [
      ...visitedUrls,
      normalizeComparableUrl(requestedUrl),
      normalizeComparableUrl(getLoadedSourceUrl(loadedSource)),
    ].filter(Boolean),
  );
}

/**
 * The session's entries for the databases of a source, each named by where it comes from.
 * @param {CatalogSource} loadedSource
 * @returns {CatalogEntry[]}
 */
export function createCatalogEntriesFromLoadedSource(loadedSource) {
  if (loadedSource.kind === 'database') {
    const dbId = loadedSource.inspection.overview.dbId || '(missing)';
    const dbUrl = getCatalogEntryUrl(loadedSource);
    if (!dbUrl) {
      return [];
    }

    return [
      {
        key: buildCustomCatalogEntryKey(dbId, dbUrl),
        dbId,
        dbIdApproximate: false,
        dbUrl,
        matchDbUrls: getCatalogMatchUrls(loadedSource),
        title: buildLoadedDatabaseCatalogTitle(loadedSource.inspection),
      },
    ];
  }

  return loadedSource.entries.map((entry) => ({
    key: buildCustomCatalogEntryKey(entry.dbId, entry.dbUrl),
    dbId: entry.dbId,
    dbUrl: entry.dbUrl,
    title: buildCatalogTitleFromLocation(entry.dbUrl, entry.dbId),
  }));
}

/**
 * The session's entries, those just loaded first. Only the same database loaded again updates its
 * entry: from the same URL, or from a file with the same name.
 * @param {CatalogEntry[]} nextEntries
 * @param {CatalogEntry[]} currentEntries
 */
export function mergeCustomCatalogEntries(nextEntries, currentEntries) {
  const remainingEntries = [...currentEntries];
  const mergedEntries = nextEntries.map((entry) => {
    const sameUrlIndex = findSameUrlIndex(entry, remainingEntries);
    const index = sameUrlIndex !== -1 ? sameUrlIndex : remainingEntries.findIndex((current) => isUploadedAgain(entry, current));
    return index === -1 ? entry : mergeCatalogEntry(entry, remainingEntries.splice(index, 1)[0]);
  });
  return [...mergedEntries, ...remainingEntries];
}

/**
 * A custom entry that takes the place of the catalog's has its title there; the others come first.
 * @param {CatalogEntry[]} customEntries
 * @param {CatalogEntry[]} runtimeEntries
 */
export function mergeCatalogEntries(customEntries, runtimeEntries) {
  const mergedRuntimeEntries = [...runtimeEntries];
  /** @type {CatalogEntry[]} */
  const unmatchedCustomEntries = [];

  for (const customEntry of customEntries) {
    const matchingIndex = findCatalogOverrideIndex(customEntry, mergedRuntimeEntries, customEntries);
    if (matchingIndex === -1) {
      unmatchedCustomEntries.push(customEntry);
      continue;
    }

    const runtimeEntry = mergedRuntimeEntries[matchingIndex];
    mergedRuntimeEntries[matchingIndex] = { ...mergeCatalogEntry(customEntry, runtimeEntry), title: runtimeEntry.title };
  }

  return [...unmatchedCustomEntries, ...mergedRuntimeEntries];
}

/**
 * The catalog to choose versions of a database from (the chooser of Compare): all its databases, each with
 * its real db_id once it was opened, after the opened ones it does not have. In the merged catalog, one
 * opened from another URL can take the place of the catalog's with its db_id, which is the one to compare
 * it with.
 * @param {CatalogEntry[]} customEntries
 * @param {CatalogEntry[]} runtimeEntries
 * @returns {CatalogEntry[]}
 */
export function listCatalogVersions(customEntries, runtimeEntries) {
  /** @param {CatalogEntry} entry */
  const urlOf = ({ dbUrl }) => normalizeComparableUrl(dbUrl) || dbUrl;
  const runtimeUrls = new Set(runtimeEntries.map(urlOf));
  const opened = new Map(customEntries.map((entry) => [urlOf(entry), entry]));
  return [
    // By its own URL alone: a custom entry also has the one that URL led to, which may be the catalog's.
    ...customEntries.filter((entry) => !runtimeUrls.has(urlOf(entry))).map((entry) => ({ ...entry, matchDbUrls: [] })),
    ...runtimeEntries.map((entry) => {
      const openedEntry = opened.get(urlOf(entry));
      return openedEntry ? { ...entry, dbId: openedEntry.dbId, dbIdApproximate: false } : entry;
    }),
  ];
}

/** @param {Inspection} inspection */
export function buildLoadedDatabaseCatalogTitle(inspection) {
  if (inspection.source.sourceKind === 'upload') {
    return `Uploaded: ${inspection.source.sourceLabel}`;
  }

  return buildCatalogTitleFromLocation(
    inspection.source.sourceLabel || inspection.source.sourceUrl,
    inspection.overview.dbId,
  );
}

/**
 * @param {string | null} location
 * @param {string} [dbId]
 */
export function buildCatalogTitleFromLocation(location, dbId = '') {
  try {
    const parsedUrl = new URL(String(location).trim());
    const segments = parsedUrl.pathname.split('/').filter(Boolean);
    const tail = segments.slice(-2).join(' / ');
    return `${parsedUrl.hostname} / ${tail || parsedUrl.pathname || dbId || 'database'}`;
  } catch {
    const normalizedLocation = String(location || '').trim();
    return normalizedLocation || dbId || 'Custom database';
  }
}

/**
 * @param {string} dbId
 * @param {string} dbUrl
 */
export function buildCustomCatalogEntryKey(dbId, dbUrl) {
  return `custom:${normalizeCatalogDbId(dbId)}:${normalizeComparableUrl(dbUrl) || String(dbUrl).trim()}`;
}

/** @param {LoadedSource} loadedSource */
export function getCatalogEntryUrl(loadedSource) {
  if (loadedSource.kind !== 'database') {
    return '';
  }

  const source = loadedSource.inspection.source;
  if (source.sourceKind === 'upload') {
    return source.sourceUrl || '';
  }

  return source.sourceLabel || source.sourceUrl || '';
}

/** @param {LoadedSource} loadedSource */
export function getCatalogMatchUrls(loadedSource) {
  return loadedSource.kind === 'database' ? getSourceUrls(loadedSource.inspection.source) : [];
}

/**
 * The URLs a loaded source can be opened from: the one it was opened from, and the one that led to. A
 * database read in its place (`standInUrl`) is another one, with a URL of its own.
 * @param {Pick<DatabaseSource, 'sourceLabel' | 'sourceUrl' | 'standInUrl'>} source
 */
export function getSourceUrls({ sourceLabel, sourceUrl, standInUrl }) {
  return [...new Set([sourceLabel, standInUrl ? '' : sourceUrl])]
    .map((value) => normalizeComparableUrl(value))
    .filter(Boolean);
}

/**
 * @param {CatalogEntry} entry
 * @param {CatalogEntry[]} entries
 */
function findSameUrlIndex(entry, entries) {
  const urls = getCatalogComparableUrls(entry);
  return entries.findIndex((other) => getCatalogComparableUrls(other).some((url) => urls.includes(url)));
}

/**
 * Whether `entry` is of the file that `current` is of, uploaded again: the browser gives it another URL
 * each time.
 * @param {CatalogEntry} entry
 * @param {CatalogEntry} current
 */
function isUploadedAgain(entry, current) {
  return (
    [entry, current].every(({ dbUrl }) => dbUrl.startsWith('blob:')) &&
    current.title === entry.title &&
    normalizeCatalogDbId(current.dbId) === normalizeCatalogDbId(entry.dbId)
  );
}

/**
 * The runtime entry whose place a custom one takes, or -1.
 * @param {CatalogEntry} entry
 * @param {CatalogEntry[]} runtimeEntries
 * @param {CatalogEntry[]} customEntries
 */
function findCatalogOverrideIndex(entry, runtimeEntries, customEntries) {
  const sameUrlIndex = findSameUrlIndex(entry, runtimeEntries);
  if (sameUrlIndex !== -1) {
    return sameUrlIndex;
  }

  const dbId = normalizeCatalogDbId(entry.dbId);
  const [runtimeIndexes, customIndexes] = [runtimeEntries, customEntries].map((entries) =>
    entries.flatMap((other, index) => (normalizeCatalogDbId(other.dbId) === dbId ? [index] : [])),
  );
  return runtimeIndexes.length === 1 && customIndexes.length === 1 ? runtimeIndexes[0] : -1;
}

/** @param {string} dbId */
export function normalizeCatalogDbId(dbId) {
  return String(dbId || '').trim().toLowerCase();
}

/**
 * The URL of the first catalog entry with `dbId`, ignoring letter case, or '': what a link that
 * names a database by its db_id opens.
 * @param {CatalogEntry[]} entries
 * @param {string} dbId
 */
export function findCatalogDatabaseUrl(entries, dbId) {
  const wanted = normalizeCatalogDbId(dbId);
  return (wanted && entries.find((entry) => normalizeCatalogDbId(entry.dbId) === wanted)?.dbUrl) || '';
}

/**
 * `entry` in the place of `replaced`, whose URLs find it too.
 * @param {CatalogEntry} entry
 * @param {CatalogEntry} replaced
 * @returns {CatalogEntry}
 */
function mergeCatalogEntry(entry, replaced) {
  return { ...entry, matchDbUrls: [...new Set([...getCatalogComparableUrls(entry), ...getCatalogComparableUrls(replaced)])] };
}

/** @param {{ dbUrl?: string, matchDbUrls?: string[] } | null} entry */
export function getCatalogComparableUrls(entry) {
  const matchDbUrls = Array.isArray(entry?.matchDbUrls) ? entry.matchDbUrls : [];
  const normalizedUrls = [
    ...matchDbUrls,
    normalizeComparableUrl(entry?.dbUrl),
  ].filter(Boolean);

  return [...new Set(normalizedUrls)];
}
