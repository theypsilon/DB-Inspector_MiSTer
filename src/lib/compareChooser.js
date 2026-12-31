import { COMPARABLE_COUNT_IN_WORDS, MAX_COMPARED_DATABASES, canCompareCount, countInWords, createSideGroups, describeSides } from './compare.js';
import { getCatalogEntryUrl } from './catalog.js';
import { countOf, entryKeys, findLoadedKeys } from './selection.js';
import { isLinkedDbId } from './urlState.js';

/** @import { Inspection } from './database.js' */
/** @import { SessionDatabase } from './combinedFilters.js' */
/** @import { SideGroup } from './compare.js' */
/** @import { FilterValue } from './filterDefaults.js' */
/** @import { ChoiceEntry, KnownEntry } from './selection.js' */
/** @import { LinkSession } from './urlState.js' */

// The chooser of Compare: the databases to compare, each in its place, chosen from the catalog, by URL
// or from files. The model holds its state and reads what is chosen (see compareTool.js); this is what
// the page, or the dialog that adds to a comparison, shows of it.

/**
 * A database in a place of the chooser, or what is being read to take it.
 * @typedef {object} CompareItem
 * @property {number} id
 * @property {string} label Where it comes from: its URL, or its file.
 * @property {Partial<ChoiceEntry> | null} entry What it was chosen as: an entry of the catalog, of a list or of
 *   files, or just a URL (`{ dbUrl }`); null for a database that was read already and for a file.
 * @property {SessionDatabase | null} database null while it is being read.
 */

/**
 * The databases of a list, or those found in files, that the chooser offers instead of the catalog's.
 * @typedef {{ label: string, entries: ChoiceEntry[], misterFilter: string | null }} CompareSource
 */

/**
 * The places of the chooser, in order: one for each database, and the empty ones, as many as two
 * databases need, and one more while more can be compared. `group` has the mark and the colors its
 * database gets in the comparison; the place for one more has none yet.
 * @param {CompareItem[]} items
 * @returns {{ item: CompareItem | null, group: SideGroup | null, name: string, from: string }[]}
 *   `name` is '' while the db_id is not known
 */
export function describeComparePlaces(items) {
  const dbIds = items.map(({ database, entry }) => database?.inspection.overview.dbId || entry?.dbId || '');
  const count = Math.max(2, items.length);
  const sides = describeSides(Array.from({ length: count }, (_, index) => dbIds[index] ?? ''));
  const groupOf = createSideGroups(sides);
  return Array.from({ length: Math.min(MAX_COMPARED_DATABASES, Math.max(2, items.length + 1)) }, (_, index) => ({
    item: items[index] ?? null,
    group: index < count ? groupOf(1 << index) : null,
    name: dbIds[index] ? sides[index].name : '',
    from: items[index]?.label ?? '',
  }));
}

const MOST = countInWords(MAX_COMPARED_DATABASES);
/** What the chooser says when every place is taken. */
export const CHOOSER_FULL = `${MOST[0].toUpperCase()}${MOST.slice(1)} is the most: remove one to add another.`;

/**
 * Whether the databases can be compared, whether every place is taken (`full`), so that none can be added
 * until one is removed, and what the chooser says about it.
 * @param {CompareItem[]} items
 */
export function describeCompareStatus(items) {
  const full = items.length >= MAX_COMPARED_DATABASES;
  const reading = items.filter(({ database }) => !database).length;
  if (reading) {
    return { ready: false, full, text: `Reading ${countOf(reading, 'database')}…` };
  }
  if (!canCompareCount(items.length)) {
    const text = items.length ? 'Choose one more database.' : `Choose ${COMPARABLE_COUNT_IN_WORDS} databases.`;
    return { ready: false, full, text };
  }
  return { ready: true, full, text: full ? `Ready to compare. ${CHOOSER_FULL}` : 'Ready to compare, or add another.' };
}

/**
 * The keys of the listed entries that are in the chooser's places, or being read into them.
 * @param {KnownEntry[]} entries
 * @param {CompareItem[]} items
 * @returns {Set<string>}
 */
export function findChosenKeys(entries, items) {
  const chosen = findLoadedKeys(entries, items.flatMap(({ database }) => database ?? []));
  const reading = new Set(items.flatMap(({ database, entry }) => (database || !entry ? [] : entryKeys(entry))));
  for (const entry of entries) {
    if (entryKeys(entry).some((key) => reading.has(key))) {
      chosen.add(entry.key);
    }
  }
  return chosen;
}

/**
 * The entries of a list, or of files, that join the databases in the chooser: those that are not there, or
 * all of them when they all are, to compare what is there with what their sources hold now.
 * @param {ChoiceEntry[]} entries
 * @param {CompareItem[]} items
 */
export function entriesToJoin(entries, items) {
  const chosenKeys = findChosenKeys(entries, items);
  const others = entries.filter(({ key }) => !chosenKeys.has(key));
  return others.length ? others : entries;
}

/**
 * The database an entry is in the chooser as: the last one chosen, when several come from it. null when it
 * is not there.
 * @param {CompareItem[]} items
 * @param {KnownEntry} entry
 */
export function findChosenItem(items, entry) {
  return [...items].reverse().find((item) => findChosenKeys([entry], [item]).size > 0) ?? null;
}

/**
 * The database in the chooser that comes from the same URL or file as `database`, if any.
 * @param {CompareItem[]} items
 * @param {{ inspection: Inspection }} database
 */
export function findSameItem(items, { inspection }) {
  return findChosenItem(items, {
    key: '',
    dbUrl: getCatalogEntryUrl({ kind: 'database', inspection }),
    hash: inspection.source.contentHash,
  });
}

/**
 * The URLs that name the chosen databases in the page's link: those of the ones that have one, being
 * read or not.
 * @param {CompareItem[]} items
 * @returns {string[]}
 */
export function chosenUrls(items) {
  return items.flatMap(({ database, entry }) => {
    if (!database) {
      // An uploaded one has no URL, which isLinkedDbId says as well.
      return entry && !isLinkedDbId(entry.dbUrl) ? [/** @type {string} */ (entry.dbUrl)] : [];
    }
    const { sourceKind, sourceLabel } = database.inspection.source;
    return sourceKind === 'url' ? [sourceLabel] : [];
  });
}

/**
 * The page's link while its databases are being chosen (see urlState.js), with the FILTER they are to be
 * compared under. With two or more, it says that they are still being chosen: the link of their
 * comparison is another, uploads or not, so Back returns from it to the chooser.
 * @param {CompareItem[]} items
 * @param {FilterValue} filter
 * @returns {LinkSession}
 */
export function buildChooserLink(items, filter) {
  return { databases: chosenUrls(items), compare: items.length > 1 ? 'choose' : 'differences', filter, overrides: {} };
}
