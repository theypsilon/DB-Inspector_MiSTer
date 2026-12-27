import { canCompareCount, createSideGroups, describeSides } from './compare.js';
import { countOf, entryKeys, findLoadedKeys } from './selection.js';

// The Compare dialog: the databases to compare, each in its place, chosen from the catalog, by URL or
// from files. The app model holds its state and reads what is chosen (see openCompareDialog in
// appModel.js); this is what the dialog shows of it.

/**
 * A database in a place of the dialog, or what is being read to take it.
 * @typedef {object} CompareItem
 * @property {number} id
 * @property {string} label Where it comes from: its URL, or its file.
 * @property {any} entry What it was chosen as: an entry of the catalog, of a list or of files, or just a URL
 *   (`{ dbUrl }`); null for a loaded database and for a file.
 * @property {{ inspection: any, filterDefaults: any } | null} database null while it is being read.
 * @property {CompareItem | null} replaced What was in its place, which is back if it cannot be read.
 */

/**
 * The databases of a list, or those found in files, that the dialog offers instead of the catalog's.
 * @typedef {{ label: string, entries: any[], misterFilter: string | null }} CompareSource
 */

/** @typedef {{ items: CompareItem[], url: string, source: CompareSource | null, error: string }} CompareDialog */

/**
 * The places of the dialog, in order: one for each database, and the empty ones, as many as two
 * databases need, and one more while more can be compared. `group` has the mark and the colors its
 * database gets in the comparison; the place for one more has none yet.
 * @param {CompareItem[]} items
 * @param {number} maxCompared
 * @returns {{ item: CompareItem | null, group: import('./compare.js').SideGroup | null, name: string, from: string }[]}
 *   `name` is '' while the db_id is not known
 */
export function describeComparePlaces(items, maxCompared) {
  const dbIds = items.map(({ database, entry }) => database?.inspection.overview.dbId || entry?.dbId || '');
  const count = Math.max(2, items.length);
  const sides = describeSides(Array.from({ length: count }, (_, index) => dbIds[index] ?? ''));
  const groupOf = createSideGroups(sides);
  return Array.from({ length: Math.min(maxCompared, Math.max(2, items.length + 1)) }, (_, index) => ({
    item: items[index] ?? null,
    group: index < count ? groupOf(1 << index) : null,
    name: dbIds[index] ? sides[index].name : '',
    from: items[index]?.label ?? '',
  }));
}

/**
 * Whether the databases can be compared, and what the dialog says about it.
 * @param {CompareItem[]} items
 * @param {number} maxCompared
 */
export function describeCompareStatus(items, maxCompared) {
  const reading = items.filter(({ database }) => !database).length;
  if (reading) {
    return { ready: false, text: `Reading ${countOf(reading, 'database')}…` };
  }
  if (!canCompareCount(items.length, maxCompared)) {
    return { ready: false, text: items.length ? 'Choose one more database.' : 'Choose two databases.' };
  }
  return { ready: true, text: items.length < maxCompared ? 'Ready to compare, or add another.' : 'Ready to compare.' };
}

/**
 * The keys of the listed entries that are in the dialog's places, or being read into them.
 * @param {any[]} entries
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
 * The database an entry is in the dialog as: the last one chosen, when several come from it. null when it is
 * not there.
 * @param {CompareItem[]} items
 * @param {any} entry
 */
export function findChosenItem(items, entry) {
  return [...items].reverse().find((item) => findChosenKeys([entry], [item]).size > 0) ?? null;
}

/**
 * What the dialog's own link changes of the page's (see buildLinkUrl): it names the databases that
 * have a URL. With two or more, it is the link of their comparison.
 * @param {CompareItem[]} items
 * @returns {Partial<import('./urlState.js').Link>}
 */
export function compareDialogLink(items) {
  const databases = items
    .map(({ database }) => database?.inspection.source)
    .filter((source) => source?.sourceKind === 'url')
    .map(({ sourceLabel }) => sourceLabel);
  return { databases, compare: 'differences', overrides: {}, at: '' };
}
