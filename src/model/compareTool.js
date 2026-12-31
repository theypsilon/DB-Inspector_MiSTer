import { addVisitedUrls } from '../lib/catalog.js';
import { NO_COMBINED_FILTERS, UNSET_FILTER, addIncomingDatabaseFilters } from '../lib/combinedFilters.js';
import {
  MAX_COMPARED_DATABASES,
  buildComparisonLink,
  canCompareCount,
  countInWords,
  joinNames,
  startComparisonFilters,
} from '../lib/compare.js';
import {
  CHOOSER_FULL,
  buildChooserLink,
  chosenUrls,
  describeCompareStatus,
  entriesToJoin,
  findChosenItem,
  findSameItem,
} from '../lib/compareChooser.js';
import { normalizeComparableUrl } from '../lib/database.js';
import { NO_FILTER_DEFAULTS, buildListEntryFilterDefaults, listMisterFilter } from '../lib/filterDefaults.js';
import { collectLinkedDatabases, countOf, isLoadedUrl } from '../lib/selection.js';
import { offerUploads, readUploadSource } from '../lib/uploads.js';
import { pushLink, writeLinkSession } from '../lib/urlState.js';

/** @import { CatalogSource } from '../lib/catalog.js' */
/** @import { CombinedFilters, SessionDatabase } from '../lib/combinedFilters.js' */
/** @import { CompareMode } from '../lib/compare.js' */
/** @import { CompareItem, CompareSource } from '../lib/compareChooser.js' */
/** @import { DatabaseSource, LoadedDatabase, LoadedSource } from '../lib/database.js' */
/** @import { FilterValue } from '../lib/filterDefaults.js' */
/** @import { ChoiceEntry } from '../lib/selection.js' */
/** @import { UploadRecord, UploadSource } from '../lib/uploads.js' */
/** @import { Link, readLink } from '../lib/urlState.js' */
/** @import { AppState, LoadCtx, StateUpdate, Tool } from './appModel.js' */

// Compare, the page's other tool: it compares databases of its own, apart from the ones the inspector
// has loaded, so each tool stays as it was left while the other one shows (docs/design.md, 17).
//
// Its databases are chosen first, in the chooser (see compareChooser.js): each is read into a place, and
// the page's link names those that arrived. Compare then shows what differs between them. From there,
// the chooser opens again over the comparison to add another (`adding`), and Back returns to it.
//
// What both tools share comes from the app model (`app`): the state, the loads, the catalog, and
// reading databases. What Compare reads arrives only while the page shows it (see onceShown in
// appModel.js), so it can write the page's link, which is then its own.

/**
 * What Compare holds.
 * @typedef {object} CompareState
 * @property {SessionDatabase[]} databases The compared databases, in their places; none while they are being chosen.
 * @property {CompareMode} show What the page shows of them.
 * @property {CombinedFilters} filters The FILTER they share, and own filters for Combine, by db_id: those they had,
 *   and maybe others.
 * @property {CombinedFilters} debouncedFilters
 * @property {CompareItem[]} items The databases in the chooser's places: the compared ones, until some are added to
 *   them.
 * @property {string} url The chooser's URL box.
 * @property {CompareSource | null} source What the chooser lists instead of the catalog.
 * @property {string} search What the chooser's list is searched for.
 * @property {boolean} adding Whether the chooser is open over the comparison.
 * @property {string} error What could not be opened.
 * @property {string} loadingMessage What a link's databases are waiting for.
 */

/** @type {Readonly<CompareState>} */
export const NOTHING_COMPARED = Object.freeze({
  databases: [],
  show: 'differences',
  filters: NO_COMBINED_FILTERS,
  debouncedFilters: NO_COMBINED_FILTERS,
  items: [],
  url: '',
  source: null,
  search: '',
  adding: false,
  error: '',
  loadingMessage: '',
});

/**
 * Whether one of Compare's links names a comparison, rather than databases still being chosen.
 * @param {Pick<Link, 'compare' | 'databases'>} link
 */
function namesComparison({ compare, databases }) {
  return compare !== null && compare !== 'choose' && databases.length > 1;
}

/** @param {string[]} urls */
function fetchingMessage(urls) {
  return `Fetching ${countOf(urls.length, 'database')}...`;
}

/**
 * What Compare holds as the page opens with a link, which it reads once the page is drawn.
 * @param {Link} link
 * @returns {CompareState}
 */
export function openedByLink(link) {
  return namesComparison(link)
    ? { ...NOTHING_COMPARED, loadingMessage: fetchingMessage(link.databases.slice(0, MAX_COMPARED_DATABASES)) }
    : NOTHING_COMPARED;
}

/**
 * What the inspector has loaded, for the tool to start with.
 * @typedef {{ databases: SessionDatabase[], filterInput: string, combinedFilters: CombinedFilters }} LoadedInInspector
 */
/** A database of the chooser, once it was read. @typedef {CompareItem & { database: SessionDatabase }} ReadItem */
/**
 * What the switch brought from the inspector (`loaded`), and what Compare held then.
 * @typedef {{ loaded: LoadedInInspector, compare: CompareState }} Brought
 */

/**
 * The databases that a list, or several files, offer to the chooser, with the [mister] filter that goes with them.
 * @typedef {object} OfferedDatabases
 * @property {'ini' | 'uploads'} kind
 * @property {Pick<DatabaseSource, 'sourceLabel'>} source
 * @property {ChoiceEntry[]} entries
 * @property {string | null} misterFilter
 */

/**
 * @param {{
 *   getState: () => AppState,
 *   setState: (update: StateUpdate) => void,
 *   showTool: (tool: Tool, options?: { afresh?: boolean }) => void,
 *   endLoads: (tool: Tool) => void,
 *   whenRead: <T>(ctx: LoadCtx, reading: Promise<T>) => Promise<T>,
 *   whenShown: <T>(tool: Tool, reading: Promise<T>) => Promise<T>,
 *   showFromTop: () => void,
 *   addToCatalog: (loadedSource: CatalogSource) => void,
 *   readEntry: (entry: Partial<ChoiceEntry>, options?: { reload?: boolean }) => Promise<LoadedSource>,
 *   readLinked: (url: string) => Promise<LoadedSource>,
 *   readFile: (file: File) => Promise<LoadedSource>,
 *   nameUpload: (url: string) => string | undefined,
 * }} app
 */
export function createCompareTool(app) {
  const { getState, setState, showTool, endLoads, whenRead, whenShown, showFromTop, addToCatalog, readEntry, readLinked, readFile, nameUpload } =
    app;
  // The last number of a database in the chooser.
  let itemCount = 0;
  // What the switch brought here from the inspector.
  /** @type {Brought | null} */
  let brought = null;

  /** @returns {CompareState} */
  const held = () => getState().compare;

  /** @param {Partial<CompareState> | ((compare: CompareState) => Partial<CompareState>)} change */
  function update(change) {
    setState(({ compare }) => {
      const changes = typeof change === 'function' ? change(compare) : change;
      return /** @type {(keyof CompareState)[]} */ (Object.keys(changes)).every((key) => Object.is(compare[key], changes[key]))
        ? {}
        : { compare: { ...compare, ...changes } };
    });
  }

  /**
   * @param {Pick<CompareItem, 'label'> & Partial<CompareItem>} item
   * @returns {CompareItem}
   */
  function createItem({ label, entry = null, database = null }) {
    itemCount += 1;
    return { id: itemCount, label, entry, database };
  }

  /** @param {SessionDatabase[]} databases */
  function createItems(databases) {
    return databases.map((database) => createItem({ label: database.inspection.source.sourceLabel, database }));
  }

  // Whether nothing changed here since the switch brought the inspector's databases.
  function isAsBrought() {
    const compare = held();
    return (
      brought !== null &&
      /** @type {(keyof CompareState)[]} */ (['databases', 'filters', 'show']).every((key) => compare[key] === /** @type {Brought} */ (brought).compare[key]) &&
      compare.items.length === brought.compare.items.length &&
      compare.items.every(({ database }, index) => database === /** @type {Brought} */ (brought).compare.items[index].database)
    );
  }

  // Whether it holds databases of its own, or is loading them, rather than none or the inspector's.
  function hasItsOwn() {
    const { items, loadingMessage } = held();
    return (items.length > 0 || loadingMessage !== '') && !isAsBrought();
  }

  /** @param {string[]} names */
  function tooManyMessage(names) {
    return `Only ${countInWords(MAX_COMPARED_DATABASES)} databases can be compared at a time, so ${joinNames(names)} ${names.length === 1 ? 'was' : 'were'} not opened.`;
  }

  /**
   * Shows databases compared with each other (see compare.js).
   * @param {SessionDatabase[]} databases
   * @param {CompareState['filters']} filters
   * @param {{ show?: CompareState['show'], pushHistory?: boolean, error?: string }} [options]
   */
  function showComparison(databases, filters, { show = 'differences', pushHistory = true, error = '' } = {}) {
    update({
      databases,
      show,
      filters,
      debouncedFilters: filters,
      items: createItems(databases),
      url: '',
      adding: false,
      error,
      loadingMessage: '',
    });
    writeLinkSession(buildComparisonLink(databases, filters, show), { pushHistory });
  }

  /**
   * Shows the chooser with databases in its places, to be compared under `filters`.
   * @param {CompareState['items']} items
   * @param {CompareState['filters']} filters
   * @param {{ pushHistory?: boolean, error?: string }} [options]
   */
  function showChosen(items, filters, { pushHistory = false, error = '' } = {}) {
    update({ databases: [], items, filters, debouncedFilters: filters, adding: false, error, loadingMessage: '' });
    writeChosen({ pushHistory });
  }

  /**
   * The page's link names what is chosen, to share it or to load the page again. While adding to a
   * comparison, it keeps naming the comparison.
   * @param {{ pushHistory?: boolean }} [options]
   */
  function writeChosen({ pushHistory = false } = {}) {
    const { databases, items, filters } = held();
    if (!databases.length) {
      writeLinkSession(buildChooserLink(items, filters.shared), { pushHistory });
    }
  }

  // Goes to Compare for something new: nothing stays of what it held.
  function startOver() {
    showTool('compare', { afresh: true });
    endLoads('compare');
    update(NOTHING_COMPARED);
  }

  /**
   * The switch goes to Compare, as it was left. While it has nothing of its own, it starts with what the
   * inspector has: one database is chosen already, and as many as can be compared are, at once.
   * @param {LoadedInInspector} loaded
   */
  function arrive(loaded) {
    const { databases } = loaded;
    const isSame =
      isAsBrought() &&
      /** @type {(keyof LoadedInInspector)[]} */ (Object.keys(loaded)).every((key) => loaded[key] === /** @type {Brought} */ (brought).loaded[key]);
    if (!databases.length || hasItsOwn() || isSame) {
      showTool('compare');
      return;
    }

    showTool('compare', { afresh: true });
    const filters = startComparisonFilters(loaded);
    if (canCompareCount(databases.length)) {
      showComparison(databases, filters, { pushHistory: false });
    } else {
      showChosen(databases.length === 1 ? createItems(databases) : [], filters);
    }
    brought = { loaded, compare: held() };
  }

  /**
   * "Compare with…", on the database the inspector shows: it joins those being chosen here, unless it
   * is one of them. With none being chosen, a new choice starts with it.
   * @param {LoadedInInspector} loaded
   */
  function compareWith(loaded) {
    const { databases, items, filters } = held();
    const started = startComparisonFilters(loaded);
    if (!items.length || databases.length || isAsBrought()) {
      startOver();
      showChosen(createItems(loaded.databases), started);
      return;
    }

    showTool('compare');
    showFromTop();
    if (findSameItem(items, loaded.databases[0])) {
      update({ error: '' });
    } else if (items.length >= MAX_COMPARED_DATABASES) {
      update({ error: CHOOSER_FULL });
    } else {
      showChosen([...items, ...createItems(loaded.databases)], {
        shared: filters.shared.isSet ? filters.shared : started.shared,
        overrides: { ...started.overrides, ...filters.overrides },
      });
    }
  }

  /**
   * "Compare the two", of a database of the inspector and one that could not be combined with it.
   * @param {LoadedInInspector} loaded
   * @param {SessionDatabase[]} two
   */
  function compareTwo(loaded, two) {
    startOver();
    showComparison(two, startComparisonFilters(loaded, two), { pushHistory: false });
  }

  /**
   * "Compare the two", of two databases of the catalog, or of a list or files, that could not be selected
   * together. They are compared once both are read, under the [mister] filter chosen with them, or the
   * FILTER the user typed.
   * @param {LoadedInInspector} loaded
   * @param {ChoiceEntry[]} entries
   * @param {string | null} misterFilter
   */
  async function compareEntries(loaded, entries, misterFilter) {
    startOver();
    const shared = misterFilter === null ? startComparisonFilters(loaded).shared : { isSet: true, value: misterFilter };
    showChosen([], { shared, overrides: {} });
    const readings = entries.map((entry) => chooseEntry(entry, { misterFilter }));
    const ids = held().items.map(({ id }) => id);
    await Promise.all(readings);
    const { databases, items } = held();
    if (!databases.length && items.length === ids.length && items.every(({ id }, index) => id === ids[index])) {
      compareChosen({ pushHistory: false });
    }
  }

  // Clears Compare, and nothing else of the page.
  function clear() {
    endLoads('compare');
    brought = null;
    update(NOTHING_COMPARED);
    pushLink({ compare: 'differences' });
    showFromTop();
  }

  /**
   * Opens one of Compare's links: the page's own, or the one Back, Forward or the address bar brought.
   * @param {LoadCtx} ctx
   * @param {ReturnType<typeof readLink>} link
   */
  function openLink(ctx, link) {
    const { databases: urls, filter: shared } = link;
    const show = link.compare === 'all' ? 'all' : 'differences';
    const { items, filters } = held();
    const chosen = chosenUrls(items);
    if (items.length && items.every(({ database }) => database) && chosen.length === urls.length && chosen.every((url, index) => url === urls[index])) {
      // It goes between the chooser and the comparison of the databases that are here already: they are
      // not read again, and uploads, which no link names, stay with them.
      const next = { ...filters, shared };
      if (link.compare === 'choose' || items.length < 2) {
        showChosen(items, next);
      } else {
        showComparison(/** @type {ReadItem[]} */ (items).map(({ database }) => database), next, { show, pushHistory: false });
      }
      return;
    }

    const requested = urls.slice(0, MAX_COMPARED_DATABASES);
    const left = urls.slice(requested.length);
    const error = [link.error, left.length ? tooManyMessage(left) : ''].filter(Boolean).join(' ');
    if (namesComparison(link)) {
      void loadComparison(ctx, link, requested, { show, error });
      return;
    }

    const start = { shared, overrides: {} };
    update({ ...NOTHING_COMPARED, show, filters: start, debouncedFilters: start });
    for (const url of requested) {
      void readIntoChooser({ label: url, entry: { dbUrl: url } }, async () => describeSource(await readLinked(url)));
    }
    update({ error });
  }

  /**
   * Opens the databases a link compares. With one, the others can be chosen again; with none, the link
   * stays, to try it again.
   * @param {LoadCtx} ctx
   * @param {Link} link
   * @param {string[]} requested
   * @param {{ show: CompareState['show'], error: string }} options
   */
  async function loadComparison(ctx, link, requested, { show, error }) {
    update({ ...NOTHING_COMPARED, loadingMessage: fetchingMessage(requested) });
    const results = await whenRead(ctx, Promise.allSettled(requested.map((url) => readLinked(url))));
    const { loaded, errors } = collectLinkedDatabases(requested, results, { distinct: false });
    for (const source of loaded) {
      addToCatalog(source);
    }

    const databases = loaded.map(({ inspection }) => ({ inspection, filterDefaults: NO_FILTER_DEFAULTS }));
    const filters = { shared: link.filter, overrides: link.overrides };
    const message = [error, ...errors].filter(Boolean).join(' ');
    if (databases.length > 1) {
      showComparison(databases, filters, { show, pushHistory: false, error: message });
    } else if (databases.length) {
      showChosen(createItems(databases), filters, { error: message });
    } else {
      update({ filters, debouncedFilters: filters, error: message, loadingMessage: '' });
    }
  }

  /**
   * Reads a database into the chooser's next place, if one is left. What arrives once its place is gone
   * (its database was removed, or something else opened) is forgotten. A list, or files, offer their
   * databases instead. Tells whether it could be read.
   * @param {Pick<CompareItem, 'label'> & { entry?: CompareItem['entry'], misterFilter?: string | null, visitedUrls?: Set<string> }} place
   * @param {() => Promise<LoadedDatabase | OfferedDatabases>} read
   */
  async function readIntoChooser({ label, entry = null, misterFilter = null, visitedUrls = new Set() }, read) {
    if (held().items.length >= MAX_COMPARED_DATABASES) {
      update({ error: CHOOSER_FULL });
      return false;
    }

    const item = createItem({ label, entry });
    update(({ items }) => ({ items: [...items, item], error: '' }));
    /** @type {LoadedDatabase | OfferedDatabases | null} */
    let loadedSource = null;
    let error = '';
    try {
      loadedSource = await whenShown('compare', read());
    } catch (/** @type {any} */ { message }) {
      error = /** @type {string} */ (message).includes(label) ? message : `${label}: ${message}`;
    }

    const { items } = held();
    const others = items.filter(({ id }) => id !== item.id);
    if (others.length === items.length) {
      return false;
    }

    if (loadedSource?.kind === 'database') {
      const { inspection } = loadedSource;
      // A database of the catalog is there already, unless its db_id was a guess.
      if (!entry?.dbId || entry.dbIdApproximate || inspection.source.sourceKind === 'upload') {
        addToCatalog(loadedSource);
      }
      const database = { inspection, filterDefaults: buildListEntryFilterDefaults(entry ?? {}, misterFilter) };
      update({ items: items.map((other) => (other.id === item.id ? { ...item, database } : other)) });
      writeChosen();
      return true;
    }

    // The databases not chosen yet take the empty places when there is one for each; else they are
    // listed, to choose among them.
    const joining = entriesToJoin(loadedSource?.entries ?? [], others);
    if (joining.length && joining.length <= MAX_COMPARED_DATABASES - others.length) {
      update({ items: others });
      const visited = addVisitedUrls(visitedUrls, entry?.dbUrl, /** @type {OfferedDatabases} */ (loadedSource));
      for (const next of joining) {
        void chooseEntry(next, { misterFilter: /** @type {OfferedDatabases} */ (loadedSource).misterFilter, visitedUrls: visited });
      }
      return true;
    }

    if (joining.length) {
      update({
        items: others,
        source: {
          label,
          entries: /** @type {OfferedDatabases} */ (loadedSource).entries,
          misterFilter: /** @type {OfferedDatabases} */ (loadedSource).misterFilter,
        },
        search: '',
      });
      return true;
    }

    update((compare) => ({ items: others, error: [compare.error, error || `No databases found in ${label}.`].filter(Boolean).join(' ') }));
    // With nothing left of what the link names, it stays, to try it again.
    if (others.length) {
      writeChosen();
    }
    return false;
  }

  /**
   * What a URL or a file holds, for the chooser: a list says which [mister] filter it sets, and joins
   * the catalog.
   * @param {LoadedSource} loadedSource
   * @returns {LoadedDatabase | OfferedDatabases}
   */
  function describeSource(loadedSource) {
    if (loadedSource.kind === 'database') {
      return loadedSource;
    }

    addToCatalog(loadedSource);
    return { ...loadedSource, misterFilter: listMisterFilter(loadedSource) };
  }

  /**
   * Reads the database of an entry (of the catalog, or of a list or files offered) into the chooser. One
   * that is there already is compared with what its URL holds now, so the browser's cached copy will
   * not do.
   * @param {Partial<ChoiceEntry>} entry
   * @param {{ misterFilter?: string | null, visitedUrls?: Set<string> }} [options]
   */
  function chooseEntry(entry, { misterFilter = null, visitedUrls = new Set() } = {}) {
    const url = normalizeComparableUrl(entry.dbUrl);
    const reload = isLoadedUrl(held().items.flatMap(({ database }) => database ?? []), entry.dbUrl);
    // An uploaded database of the catalog has the address of its file.
    const label = /** @type {string} */ (entry.origin ?? nameUpload(/** @type {string} */ (entry.dbUrl)) ?? entry.dbUrl);
    return readIntoChooser({ label, entry, misterFilter, visitedUrls }, async () => {
      if (url && visitedUrls.has(url)) {
        throw new Error(`Detected a loop while following linked databases from ${entry.dbUrl}.`);
      }
      return describeSource(await readEntry(entry, { reload }));
    });
  }

  /** An entry of the chooser's list: chosen, or taken out when it is there. @param {ChoiceEntry} entry */
  function toggleEntry(entry) {
    const { items, source } = held();
    const chosen = findChosenItem(items, entry);
    if (chosen) {
      removeItem(chosen.id);
    } else {
      void chooseEntry(entry, { misterFilter: source?.misterFilter ?? null });
    }
  }

  // The URL in the chooser's box, which stays there until it could be read.
  async function addUrl() {
    const dbUrl = held().url.trim();
    if (dbUrl && (await chooseEntry({ dbUrl }))) {
      update(({ url }) => (url.trim() === dbUrl ? { url: '' } : {}));
    }
  }

  /**
   * Files chosen, or files and folders dropped. One file is opened whatever it holds, or says why it
   * cannot be; several, and folders, offer the databases found in them.
   * @param {UploadSource[]} sources
   */
  function addUploads(sources) {
    if (!sources.length) {
      return;
    }

    const label = sources.length === 1 ? sources[0].name : countOf(sources.length, 'item');
    void readIntoChooser({ label }, async () => {
      /** @type {UploadRecord[]} */
      const records = [];
      for (const source of sources) {
        records.push(...(await readUploadSource(source)).records);
      }
      if (sources.length === 1 && sources[0].kind === 'file') {
        return describeSource(await readFile(records[0].file));
      }

      const { entries, lists, misterOptions } = offerUploads(records);
      for (const list of lists) {
        addToCatalog(list);
      }
      return { kind: 'uploads', source: { sourceLabel: label }, entries, misterFilter: misterOptions[0]?.filter ?? null };
    });
  }

  /** @param {number} id */
  function removeItem(id) {
    update(({ items }) => ({ items: items.filter((item) => item.id !== id), error: '' }));
    writeChosen();
  }

  /**
   * Compare, in the chooser: the databases in its places, in their order. Back returns to it.
   * @param {{ pushHistory?: boolean }} [options]
   */
  function compareChosen({ pushHistory = true } = {}) {
    const { items, filters, show, adding } = held();
    if (!describeCompareStatus(items).ready) {
      return;
    }

    // Those read here bring the filters their lists give them, for Combine.
    const next = /** @type {ReadItem[]} */ (items).reduce(
      (all, { entry, database }) => (entry ? addIncomingDatabaseFilters(all, database.inspection, database.filterDefaults) : all),
      filters,
    );
    showComparison(/** @type {ReadItem[]} */ (items).map(({ database }) => database), next, { show, pushHistory });
    if (!adding) {
      showFromTop();
    }
  }

  // Add database, in a comparison: the chooser, over it, with the compared ones in the first places.
  function openAdding() {
    const { databases } = held();
    if (databases.length && databases.length < MAX_COMPARED_DATABASES) {
      update({ adding: true, search: '', error: '' });
    }
  }

  // Closing it leaves the comparison as it was.
  function closeAdding() {
    const { adding, databases } = held();
    if (adding) {
      update({ adding: false, items: createItems(databases), url: '', search: '', error: '' });
    }
  }

  // The databases the other way around: what was missing from the first is now extra.
  function swap() {
    const { databases, filters, show } = held();
    if (databases.length) {
      showComparison([...databases].reverse(), filters, { show, pushHistory: false });
    }
  }

  /**
   * Closes one of the compared databases: the others stay compared, and the only one left waits for
   * another to be chosen.
   * @param {number} index
   */
  function remove(index) {
    const { databases, filters, show } = held();
    const rest = databases.filter((_, position) => position !== index);
    if (rest.length > 1) {
      showComparison(rest, filters, { show });
    } else if (rest.length) {
      showChosen(createItems(rest), filters, { pushHistory: true });
    }
  }

  /** @param {FilterValue} shared */
  function setFilter(shared) {
    update(({ filters }) => ({ filters: { ...filters, shared } }));
  }

  return {
    hasItsOwn,
    arrive,
    compareWith,
    compareTwo,
    compareEntries,
    clear,
    openLink,
    toggleEntry,
    /** @param {string} url */
    setUrl: (url) => update({ url }),
    addUrl: () => void addUrl(),
    addUploads,
    /** @param {string} search */
    setSearch: (search) => update({ search }),
    showCatalog: () => update({ source: null, search: '' }),
    removeItem,
    compareChosen: () => compareChosen(),
    openAdding,
    closeAdding,
    /** @param {boolean} only */
    showOnlyDifferences: (only) => update(({ databases }) => (databases.length ? { show: only ? 'differences' : 'all' } : {})),
    swap,
    remove,
    /** @param {string} value */
    setFilter: (value) => setFilter({ isSet: true, value }),
    resetFilter: () => setFilter(UNSET_FILTER),
  };
}
