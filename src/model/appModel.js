import {
  loadDatabaseSourceBytes,
  loadDatabaseSourceUrl,
  loadRuntimeDatabaseCatalog,
  normalizeComparableUrl,
} from '../lib/database.js';
import {
  createCatalogEntriesFromLoadedSource,
  findCatalogDatabaseUrl,
  getLoadedSourceUrl,
  mergeCatalogEntries,
  mergeCustomCatalogEntries,
} from '../lib/catalog.js';
import { MAX_COMPARED_DATABASES, buildComparisonLink, canCompareCount, startComparisonFilters } from '../lib/compare.js';
import { describeCompareStatus, findChosenItem } from '../lib/compareDialog.js';
import {
  NO_FILTER_DEFAULTS,
  buildListEntryFilterDefaults,
  listMisterFilter,
  resolveDownloaderFilter,
  shouldConfirmFilterOverride,
} from '../lib/filterDefaults.js';
import { INITIAL_FILTER_SYNC, reduceFilterSync } from '../lib/filterSync.js';
import {
  NO_COMBINED_FILTERS,
  UNSET_FILTER,
  addDatabasesToSession,
  buildCombinedLink,
  downloaderFilterInputs,
  findLoadedDbIdConflicts,
  haveDistinctDbIds,
  startSession,
} from '../lib/combinedFilters.js';
import {
  buildUploadChoice,
  collectSelectedDatabases,
  countOf,
  entriesToCompare,
  findLoadedKeys,
  isLoadedUrl,
  isReloadOf,
  selectionIncludesLoadedDatabases,
} from '../lib/selection.js';
import { chosenMisterFilter, firstMisterKey } from '../lib/pickerSelection.js';
import {
  describeStagedUploads,
  hashContent,
  offerUploads,
  readUploadSource,
  sourcesFromChosenFiles,
  sourcesFromDrop,
} from '../lib/uploads.js';
import {
  isCombinedLink,
  isLinkedDbId,
  linkedDatabaseUrl,
  openStartPage,
  readLink,
  rewriteOldLink,
  writeLinkCompareDialog,
  writeLinkDatabase,
  writeLinkDatabases,
  writeLinkFilter,
  writeLinkSession,
} from '../lib/urlState.js';
import { FILTER_INPUT_DEBOUNCE_MS, settleWithConcurrency } from '../lib/utils.js';
import {
  selectChoice,
  selectEffectiveDefaultFilter,
  selectInspection,
  selectInspectionKeyBase,
  selectIsCombined,
  selectIsComparing,
} from './selectors.js';

// How many databases chosen together are fetched at the same time.
const SELECTION_FETCH_CONCURRENCY = 6;

// Loaded databases that are not compared, nor being chosen to be.
const NOT_COMPARING = Object.freeze({ compare: null, compareDialog: null });

// The URLs a loaded source was reached through, to detect lists that link back to themselves.
function addVisitedUrls(visitedUrls, requestedUrl, loadedSource) {
  return new Set(
    [
      ...visitedUrls,
      normalizeComparableUrl(requestedUrl),
      normalizeComparableUrl(getLoadedSourceUrl(loadedSource)),
    ].filter(Boolean),
  );
}

// What a question to the user answers when it is dismissed (Escape, or a click outside it).
function dismissAnswer(prompt) {
  switch (prompt.kind) {
    case 'filterOverride':
      // Keeping the current filter still opens the database.
      return false;
    case 'replaceLoaded':
      // One conflict keeps the loaded database; several cancel the whole load.
      return prompt.conflicts.length === 1 ? new Set() : null;
    default:
      return null;
  }
}

function initialState() {
  return {
    // The URL box of the Fetch card.
    databaseUrl: linkedDatabaseUrl(readLink()),
    loadingMessage: '',
    addingMessage: '',
    errorMessage: '',
    // The loaded databases, each with the default filters its source contributed (its list entry
    // and the list's [mister] section).
    databases: [],
    filterInput: '',
    debouncedFilterInput: '',
    // While several databases are combined: their shared ([mister]) filter and their own filters.
    combinedFilters: NO_COMBINED_FILTERS,
    debouncedCombinedFilters: NO_COMBINED_FILTERS,
    // What the page shows of the loaded databases when they are compared rather than combined:
    // 'differences' or 'all'. Their FILTER is the shared one of combinedFilters.
    compare: null,
    // The dialog that chooses the databases to compare, while it is open (a CompareDialog, see
    // compareDialog.js).
    compareDialog: null,
    // A database list, or uploaded files, whose databases are being chosen.
    iniSource: null,
    uploadChoice: null,
    choicePickerOpen: false,
    // Files and folders chosen or dropped, waiting in the Upload card to be opened (see addUploads).
    uploads: [],
    catalogModalOpen: false,
    customCatalogOptions: [],
    runtimeCatalog: { entries: [], status: 'loading', error: '' },
    // The question waiting for an answer: { kind: 'loadMode' | 'filterOverride' | 'replaceLoaded' |
    // 'clearDatabases', ... }.
    prompt: null,
  };
}

// The app's state and everything that changes it: loading sources, combining databases, FILTER and
// its URL, and the questions asked along the way. The React view renders the state and forwards
// user actions; tests drive the same actions without a browser.
//
// The view follows the state through `subscribe` and reports each render it commits: `commit(state)`
// when the render lands (a layout effect) and `runReactions(state)` with its effects (a passive
// effect). Reactions run there, as the view's effects did, so their changes render together with
// the view's own.
//
// A user action starts from the last committed render, its `ctx` ({ databases, compare, filterInput,
// combinedFilters, runtimeEntries, databaseUrl }), as the view's handlers read the render that
// created them; back/forward navigation and shared links start from the first one, INITIAL_CTX (an
// empty FILTER and catalog). What an action reads after it waited (the databases it combines with,
// FILTER) comes from `refs`, which follow the renders with the effects and which showing databases
// updates at once.
//
// Loads have a mode: 'replace' shows what they open instead of the loaded databases, 'add' combines
// it with them, and 'compare' compares it with them. What was opened last decides what the page
// shows, however long what was opened before it takes to arrive (see startLoad). `maxCompared` is how
// many databases can be compared; tests raise it.
/** @param {{ maxCompared?: number }} [options] */
export function createAppModel({ maxCompared = MAX_COMPARED_DATABASES } = {}) {
  rewriteOldLink();
  let state = initialState();
  let committed = state;
  const INITIAL_CTX = Object.freeze({
    databases: state.databases,
    compare: state.compare,
    filterInput: state.filterInput,
    combinedFilters: state.combinedFilters,
    runtimeEntries: state.runtimeCatalog.entries,
    databaseUrl: state.databaseUrl,
  });
  const listeners = new Set();
  const refs = {
    inspection: null,
    databases: state.databases,
    filterInput: state.filterInput,
    combinedFilters: state.combinedFilters,
    iniSource: state.iniSource,
  };
  let filterSync = INITIAL_FILTER_SYNC;
  // Uploaded database files by the object URL that names them in the catalog: { file, label }.
  const uploadedFiles = new Map();
  let pendingPrompt = null;
  let promptCount = 0;
  // The number of the last load that replaced what the page shows (see startLoad).
  let lastLoad = 0;
  // The runtime catalog's load, once started.
  let runtimeCatalogLoad = null;
  // The last upload's number, and whether uploads are being read.
  let uploadCount = 0;
  let readingUploads = false;
  // The last number of a database in the Compare dialog.
  let compareItemCount = 0;
  let started = false;
  let connected = false;

  function getState() {
    return state;
  }

  /**
   * @param {() => void} listener
   * @returns {() => void} what unsubscribes it
   */
  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function setState(update) {
    const changes = typeof update === 'function' ? update(state) : update;
    if (Object.keys(changes).every((key) => Object.is(state[key], changes[key]))) {
      return;
    }

    state = { ...state, ...changes };
    for (const listener of listeners) {
      listener();
    }
  }

  // The render the view committed last: what user actions start from.
  function commit(snapshot) {
    committed = snapshot;
  }

  function makeCtx() {
    return {
      databases: committed.databases,
      compare: committed.compare,
      filterInput: committed.filterInput,
      combinedFilters: committed.combinedFilters,
      runtimeEntries: committed.runtimeCatalog.entries,
      databaseUrl: committed.databaseUrl,
    };
  }

  function updateFilterSync(event) {
    const result = reduceFilterSync(filterSync, event);
    filterSync = result.state;
    return result.filterToApply;
  }

  // Reactions run after each committed render, as the view's effects did: in order, each only when
  // its dependencies changed, reading that render's state. Their changes render next. `refs` follow
  // the renders; FILTER reacts to a new source and settles after a pause; and the address follows
  // FILTER and the combined or compared databases.
  const reactions = [
    { deps: (s) => [selectInspection(s)], run: (s) => void (refs.inspection = selectInspection(s)) },
    { deps: (s) => [s.databases], run: (s) => void (refs.databases = s.databases) },
    { deps: (s) => [s.filterInput], run: (s) => void (refs.filterInput = s.filterInput) },
    { deps: (s) => [s.combinedFilters], run: (s) => void (refs.combinedFilters = s.combinedFilters) },
    {
      // A new source (or a new default filter) resets FILTER.
      deps: (s) => [selectEffectiveDefaultFilter(s), selectInspectionKeyBase(s)],
      run: (s) => {
        const linkFilter = readLink().filter;
        const filterToApply = updateFilterSync({
          type: 'sourceChanged',
          hasInspection: Boolean(selectInspection(s)),
          sharedFilter: { isPresent: linkFilter.isSet, value: linkFilter.value },
          effectiveDefaultFilter: selectEffectiveDefaultFilter(s),
        });
        if (filterToApply !== null) {
          setState({ filterInput: filterToApply, debouncedFilterInput: filterToApply });
        }
      },
    },
    {
      deps: (s) => [s.debouncedFilterInput, s.filterInput],
      run: (s) => {
        if (s.filterInput === s.debouncedFilterInput) {
          return undefined;
        }

        const timeoutId = window.setTimeout(() => {
          setState({ debouncedFilterInput: s.filterInput });
        }, FILTER_INPUT_DEBOUNCE_MS);
        return () => window.clearTimeout(timeoutId);
      },
    },
    {
      deps: (s) => [selectInspection(s), selectInspectionKeyBase(s), s.debouncedFilterInput],
      run: (s) => {
        updateFilterSync({
          type: 'filterSettled',
          hasInspection: Boolean(selectInspection(s)),
          debouncedFilter: s.debouncedFilterInput,
        });
      },
    },
    { deps: (s) => [s.iniSource], run: (s) => void (refs.iniSource = s.iniSource) },
    {
      deps: (s) => [selectEffectiveDefaultFilter(s), selectInspection(s), s.debouncedFilterInput],
      run: (s) => {
        const inspection = selectInspection(s);
        if (!inspection || !filterSync.urlWritesEnabled) {
          return;
        }

        if (inspection.source.sourceKind !== 'url' || s.debouncedFilterInput === selectEffectiveDefaultFilter(s)) {
          writeLinkFilter('', { isPresent: false });
          return;
        }

        writeLinkFilter(s.debouncedFilterInput, { isPresent: true });
      },
    },
    {
      deps: (s) => [s.combinedFilters, s.debouncedCombinedFilters],
      run: (s) => {
        if (s.combinedFilters === s.debouncedCombinedFilters) {
          return undefined;
        }

        const timeoutId = window.setTimeout(() => {
          setState({ debouncedCombinedFilters: s.combinedFilters });
        }, FILTER_INPUT_DEBOUNCE_MS);
        return () => window.clearTimeout(timeoutId);
      },
    },
    {
      deps: (s) => [s.compare, selectIsCombined(s), s.databases, s.debouncedCombinedFilters],
      run: (s) => {
        if (selectIsComparing(s)) {
          writeLinkSession(buildComparisonLink(s.databases, s.debouncedCombinedFilters, s.compare));
        } else if (selectIsCombined(s)) {
          writeLinkSession(buildCombinedLink(s.databases, s.debouncedCombinedFilters));
        }
      },
    },
    {
      // A new list or upload opens its picker.
      deps: (s) => [selectChoice(s)],
      run: (s) => {
        setState({ choicePickerOpen: Boolean(selectChoice(s)?.entries.length) });
      },
    },
  ];
  const reactionDeps = reactions.map(() => null);
  const reactionCleanups = reactions.map(() => null);

  // Runs the reactions for a committed render: the cleanups of those whose dependencies changed,
  // then their bodies.
  function runReactions(snapshot) {
    const changed = [];
    reactions.forEach((reaction, index) => {
      const deps = reaction.deps(snapshot);
      const previous = reactionDeps[index];
      if (!previous || deps.some((dep, depIndex) => !Object.is(dep, previous[depIndex]))) {
        reactionDeps[index] = deps;
        changed.push(index);
      }
    });
    for (const index of changed) {
      reactionCleanups[index]?.();
      reactionCleanups[index] = null;
    }
    for (const index of changed) {
      reactionCleanups[index] = reactions[index].run(snapshot) ?? null;
    }
  }

  // Questions to the user. One waits at a time; a new one replaces it, and the replaced one never
  // gets an answer. `onAnswer` runs as the question closes, within the same user action, so what it
  // starts renders together with the closing.
  function ask(question, onAnswer) {
    promptCount += 1;
    const prompt = { ...question, id: promptCount };
    pendingPrompt = { prompt, onAnswer };
    setState({ prompt });
  }

  function answerPrompt(answer) {
    const pending = pendingPrompt;
    if (!pending) {
      return;
    }

    pendingPrompt = null;
    setState({ prompt: null });
    pending.onAnswer(answer);
  }

  function dismissPrompt() {
    if (pendingPrompt) {
      answerPrompt(dismissAnswer(pendingPrompt.prompt));
    }
  }

  // Clear asks first, then opens the start page afresh, which leaves nothing of the loaded
  // databases behind.
  function clearDatabases() {
    ask({ kind: 'clearDatabases' }, (confirmed) => {
      if (confirmed) {
        openStartPage();
      }
    });
  }

  // Escape closes the pickers and the Compare dialog, and dismisses the question.
  function escape() {
    setState({ catalogModalOpen: false });
    closeChoicePicker();
    closeCompareDialog();
    dismissPrompt();
  }

  // Closing the picker of uploaded files goes back to them, waiting in the Upload card; a list's
  // picker leaves its panel.
  function closeChoicePicker() {
    setState((current) => (current.uploadChoice ? { choicePickerOpen: false, uploadChoice: null } : { choicePickerOpen: false }));
  }

  // Ends the loads in progress, when something else decides what the page shows from now on: what they
  // wait for never arrives (see whenRead). With them go their messages, the question about them, and
  // the FILTER they kept for what they opened.
  function endLoads() {
    lastLoad += 1;
    pendingPrompt = null;
    updateFilterSync({ type: 'preserveFilter', filter: null });
    setState({ loadingMessage: '', addingMessage: '', prompt: null });
  }

  // Starts a load, and returns its ctx, which says which one it is. In place of what the page shows,
  // it ends those in progress; adding to it ends none, so several databases can be added at once.
  function startLoad(actionCtx, mode = 'replace') {
    if (mode === 'replace') {
      endLoads();
    }

    return { ...actionCtx, load: lastLoad };
  }

  // Waits for what a load reads, unless the load ends meanwhile: then it stops here for good, like a
  // question that never gets an answer.
  function whenRead(ctx, reading) {
    return new Promise((resolve, reject) => {
      const unlessEnded = (settle) => (result) => {
        if (ctx.load === lastLoad) {
          settle(result);
        }
      };
      reading.then(unlessEnded(resolve), unlessEnded(reject));
    });
  }

  function clearLoadedSource() {
    setState({
      databases: [],
      ...NOT_COMPARING,
      iniSource: null,
      uploadChoice: null,
      combinedFilters: NO_COMBINED_FILTERS,
      debouncedCombinedFilters: NO_COMBINED_FILTERS,
    });
  }

  // A database list, or uploaded files, whose databases are to be chosen. One waits at a time.
  function showListChoice(list) {
    setState({ uploadChoice: null, iniSource: list });
  }

  function showUploadChoice(nextChoice) {
    setState({ iniSource: null, uploadChoice: nextChoice });
  }

  function clearChoice() {
    setState({ iniSource: null, uploadChoice: null });
  }

  // FILTER as the user sees it: the FILTER of a database, or the shared filter of several.
  function currentFilterValue(ctx) {
    if (ctx.databases.length > 1) {
      return ctx.combinedFilters.shared.isSet ? ctx.combinedFilters.shared.value : '';
    }

    return ctx.filterInput;
  }

  function queueCurrentFilterForPreservedLoad(ctx, preserveCurrentFilter) {
    // Combined databases hand their shared filter over to a database loaded alone.
    const currentFilter = currentFilterValue(ctx);
    updateFilterSync({
      type: 'preserveFilter',
      filter: preserveCurrentFilter && String(currentFilter).trim() ? currentFilter : null,
    });
  }

  // Loads started by the user: when databases are already loaded, first ask whether to combine or
  // compare them.
  function requestLoad(ctx, start, incomingCount = 1) {
    if (!ctx.databases.length) {
      start('replace');
      return;
    }

    const canCompare = canCompareCount(ctx.databases.length + incomingCount, maxCompared);
    ask({ kind: 'loadMode', incomingCount, canCombine: !selectIsComparing(ctx), canCompare }, (mode) => {
      if (mode) {
        start(mode);
      }
    });
  }

  // Asks which databases being combined should replace the loaded ones with their db_id (see
  // findLoadedDbIdConflicts). Resolves to the db_ids to replace, or null when cancelled.
  function askToReplaceLoaded(conflicts) {
    return new Promise((resolve) => ask({ kind: 'replaceLoaded', conflicts }, resolve));
  }

  // Asks before an entry's own filter replaces a FILTER with terms. Returns whether it asked; the
  // answer then opens the entry with its filter (onAccept) or keeping FILTER (onDecline).
  function maybeConfirmFilterOverride(ctx, { nextFilter, nextFilterPresent, onAccept, onDecline }) {
    const currentFilter = String(currentFilterValue(ctx));
    if (!shouldConfirmFilterOverride({ currentFilter, nextFilter, nextFilterPresent })) {
      return false;
    }

    ask({ kind: 'filterOverride', currentFilter, nextFilter }, (accept) => {
      if (accept) {
        onAccept();
      } else {
        onDecline();
      }
    });
    return true;
  }

  function registerSourceInCatalog(ctx, loadedSource) {
    setState((current) => ({
      customCatalogOptions: mergeCustomCatalogEntries(
        createCatalogEntriesFromLoadedSource(
          loadedSource,
          mergeCatalogEntries(current.customCatalogOptions, ctx.runtimeEntries),
        ),
        current.customCatalogOptions,
      ),
    }));
  }

  function openFile(ctx, file) {
    if (!file) {
      return;
    }

    if (!ctx.databases.length) {
      void loadFile(ctx, file);
      return;
    }

    void readSourceThenAsk(ctx, `Loading ${file.name}...`, () => readUploadedFile(file), (loadedSource, mode) =>
      openUploadedSource(ctx, loadedSource, mode),
    );
  }

  // Files and folders chosen or dropped wait in the Upload card, each added as an item of its own,
  // read one at a time with its progress, until Open opens what they hold (openUploads).
  function addUploads(sources) {
    if (!sources.length) {
      return;
    }

    const added = sources.map((source) => {
      uploadCount += 1;
      return { id: uploadCount, kind: source.kind, name: source.name, source, phase: 'waiting', visited: 0, read: 0, total: 0, files: 0, result: null };
    });
    setState((current) => ({ uploads: [...current.uploads, ...added] }));
    void readUploads();
  }

  // Changes an upload, unless it was removed.
  function updateUpload(id, changes) {
    setState((current) =>
      current.uploads.some((upload) => upload.id === id)
        ? { uploads: current.uploads.map((upload) => (upload.id === id ? { ...upload, ...changes } : upload)) }
        : {},
    );
  }

  // Reads the waiting uploads in the order they were added. Progress is told at each whole percent.
  async function readUploads() {
    if (readingUploads) {
      return;
    }

    readingUploads = true;
    try {
      for (let upload = nextWaitingUpload(); upload; upload = nextWaitingUpload()) {
        const { id } = upload;
        updateUpload(id, { phase: upload.kind === 'folder' ? 'listing' : 'reading' });
        let percent = -1;
        try {
          const result = await readUploadSource(upload.source, ({ visited, read, total, files }) => {
            if (visited !== undefined) {
              updateUpload(id, { visited });
              return;
            }
            const next = total ? Math.floor((100 * read) / total) : 0;
            if (next !== percent) {
              percent = next;
              updateUpload(id, { phase: 'reading', read, total, files });
            }
          });
          updateUpload(id, { phase: 'done', read: result.size, total: result.size, files: result.files, result });
        } catch {
          updateUpload(id, { phase: 'failed' });
        }
      }
    } finally {
      readingUploads = false;
    }
  }

  function nextWaitingUpload() {
    return state.uploads.find(({ phase }) => phase === 'waiting') ?? null;
  }

  function removeUpload(id) {
    setState((current) => ({ uploads: current.uploads.filter((upload) => upload.id !== id) }));
  }

  // Open, under the uploads: a single file opens as a file always has, alone or asking to combine;
  // the only database found in several uploads opens at once; more are offered in the picker of
  // uploaded files, and the uploads wait until a selection from it opens. Lists among them join the
  // catalog for the session.
  function openUploads(ctx) {
    const { action, offer } = describeStagedUploads(committed.uploads);
    if (action.disabled) {
      return;
    }

    if (action.kind === 'file') {
      const [{ result }] = committed.uploads;
      setState({ uploads: [] });
      openFile(ctx, result.records[0].file);
      return;
    }

    for (const list of offer.lists) {
      registerSourceInCatalog(ctx, list);
    }
    const choice = buildUploadChoice(offer);
    if (action.kind === 'one') {
      setState({ uploads: [] });
      openChoiceSelection(ctx, choice.entries, { misterFilter: chosenMisterFilter(choice, firstMisterKey(choice)) });
      return;
    }

    setState({ errorMessage: '' });
    showUploadChoice(choice);
    if (!ctx.databases.length) {
      // Uploads cannot be shared, so the address no longer names a database, not even one on its way.
      endLoads();
      setState({ databaseUrl: '' });
      writeLinkDatabase('', { pushHistory: true });
    }
  }

  // With databases loaded, a new source is read before anything is asked: a list with several
  // entries opens its picker, and anything else asks whether to combine before `open` runs. The only
  // loaded database, read again from its URL, cannot be combined with itself: it opens to be
  // combined, which asks whether to reload it. (The Compare dialog compares it with what it was.)
  async function readSourceThenAsk(actionCtx, message, read, open) {
    const ctx = startLoad(actionCtx, 'add');
    setState({ addingMessage: message, errorMessage: '' });
    let loadedSource;
    try {
      loadedSource = await whenRead(ctx, read());
    } catch (error) {
      setState({ errorMessage: error.message });
      return;
    } finally {
      setState({ addingMessage: '' });
    }

    if (loadedSource.kind !== 'database' && loadedSource.entries.length > 1) {
      registerSourceInCatalog(ctx, loadedSource);
      showListChoice(loadedSource);
      return;
    }

    if (
      loadedSource.kind === 'database' &&
      ctx.databases.length === 1 &&
      isReloadOf(ctx.databases[0].inspection, loadedSource.inspection)
    ) {
      void open(loadedSource, 'add');
      return;
    }

    requestLoad(ctx, (mode) => void open(loadedSource, mode));
  }

  // Adds a database to the loaded ones. When one with its db_id is loaded, the user chooses which
  // of the two stays.
  async function addDatabase(inspection, filterDefaults) {
    const item = { inspection, filterDefaults };
    const conflicts = findLoadedDbIdConflicts(refs.databases, [item]);
    const replaceDbIds = conflicts.length ? await askToReplaceLoaded(conflicts) : new Set();
    if (conflicts.length && !replaceDbIds?.size) {
      return;
    }

    showAddedSession(
      addDatabasesToSession(
        { databases: refs.databases, filters: refs.combinedFilters },
        [item],
        refs.filterInput,
        replaceDbIds,
      ),
    );
  }

  // Shows the loaded databases after some were added or replaced: alone when only one is loaded.
  function showAddedSession(session) {
    if (session.databases.length > 1) {
      showCombinedSession(session, { pushHistory: true });
      return;
    }

    const filter = String(refs.filterInput).trim() ? refs.filterInput : null;
    showSingleDatabase(session.databases[0], { filter, preserveFilter: true });
  }

  // Compares databases with the loaded ones, which come first.
  function compareWithLoaded(items) {
    const databases = [...refs.databases, ...items];
    if (databases.length > maxCompared) {
      setState({ errorMessage: tooManyComparedMessage(items.map(({ inspection }) => inspection.source.sourceLabel)) });
      return;
    }

    const loaded = { databases: refs.databases, filterInput: refs.filterInput, combinedFilters: refs.combinedFilters };
    showComparison(databases, startComparisonFilters(loaded, items));
  }

  function tooManyComparedMessage(names) {
    return `Only ${maxCompared} databases can be compared at a time, so ${names.join(' and ')} ${names.length === 1 ? 'was' : 'were'} not opened.`;
  }

  /**
   * Shows databases compared with each other (see compare.js), or alone when there is only one.
   * @param {any[]} databases
   * @param {any} filters
   * @param {{ show?: import('../lib/compare.js').CompareMode, pushHistory?: boolean }} [options]
   */
  function showComparison(databases, filters, { show = 'differences', pushHistory = true } = {}) {
    if (databases.length < 2) {
      const { value } = filters.shared;
      showSingleDatabase(databases[0], { filter: value.trim() ? value : null, preserveFilter: true });
      return;
    }

    refs.databases = databases;
    refs.combinedFilters = filters;
    setState({ databases, compare: show, compareDialog: null, combinedFilters: filters, debouncedCombinedFilters: filters });
    writeLinkSession(buildComparisonLink(databases, filters, show), { pushHistory });
  }

  // Shows one database, with `filter` as its FILTER (or its default filter when null).
  function showSingleDatabase(database, { filter, preserveFilter }) {
    const { source } = database.inspection;
    const sharedUrl = source.sourceKind === 'url' ? source.sourceLabel : '';
    updateFilterSync({ type: 'preserveFilter', filter });
    refs.databases = [database];
    refs.combinedFilters = NO_COMBINED_FILTERS;
    setState({
      databases: [database],
      ...NOT_COMPARING,
      combinedFilters: NO_COMBINED_FILTERS,
      debouncedCombinedFilters: NO_COMBINED_FILTERS,
      databaseUrl: sharedUrl,
    });
    writeLinkDatabase(sharedUrl, { pushHistory: true, preserveFilter });
  }

  // Shows several databases together, with their filters, and puts them in the link.
  function showCombinedSession({ databases, filters }, { pushHistory = false } = {}) {
    refs.databases = databases;
    refs.combinedFilters = filters;
    setState({ databases, ...NOT_COMPARING, combinedFilters: filters, debouncedCombinedFilters: filters });
    writeLinkSession(buildCombinedLink(databases, filters), { pushHistory });
  }

  // Opens the several databases of the page's link (a shared link, or back/forward navigation),
  // combined or compared. Own filters go to the loaded databases with their db_id.
  async function loadLinkedSession(ctx, { databases: named, compare, filter: sharedFilter, overrides }) {
    // Compared databases can share a db_id, and are as many as the page compares.
    const requested = compare ? named.slice(0, maxCompared) : named;
    const left = named.slice(requested.length);
    const count = requested.length === 1 ? '1 database' : `${requested.length} databases`;
    setState({ loadingMessage: `Fetching ${count}...`, errorMessage: '' });
    clearLoadedSource();

    const results = await whenRead(ctx, Promise.allSettled(requested.map((url) => readLinkedDatabase(url))));
    const loaded = [];
    const errors = left.length ? [tooManyComparedMessage(left)] : [];
    results.forEach((result, index) => {
      const url = requested[index];
      if (result.status === 'rejected') {
        errors.push(result.reason?.message || `Could not load ${url}.`);
      } else if (result.value.kind !== 'database') {
        errors.push(`${url} is a database list. Open it alone to choose one of its databases.`);
      } else if (!compare && loaded.some(({ inspection }) => inspection.overview.dbId === result.value.inspection.overview.dbId)) {
        errors.push(
          `A database with db_id ${result.value.inspection.overview.dbId} is already loaded, so ${url} was not combined.`,
        );
      } else {
        loaded.push({ loadedSource: result.value, inspection: result.value.inspection });
      }
    });

    setState({ loadingMessage: '', errorMessage: errors.join(' ') });
    for (const { loadedSource } of loaded) {
      registerSourceInCatalog(ctx, loadedSource);
    }

    if (!loaded.length) {
      return;
    }

    const filters = {
      shared: sharedFilter,
      overrides: Object.fromEntries(
        loaded
          .map(({ inspection }) => inspection.overview.dbId)
          .filter((dbId) => Object.hasOwn(overrides, dbId))
          .map((dbId) => [dbId, overrides[dbId]]),
      ),
    };
    const next = loaded.map(({ inspection }) => ({ inspection, filterDefaults: NO_FILTER_DEFAULTS }));
    if (next.length === 1) {
      // Only one of them loaded: show it alone, with the filter it had among the others.
      const [{ inspection }] = next;
      updateFilterSync({
        type: 'preserveFilter',
        filter: resolveDownloaderFilter(downloaderFilterInputs(filters, inspection)),
      });
      setState({ databases: next, databaseUrl: inspection.source.sourceLabel });
      writeLinkDatabase(inspection.source.sourceLabel, { preserveFilter: false });
      return;
    }

    if (compare) {
      showComparison(next, filters, { show: compare, pushHistory: false });
    } else {
      showCombinedSession({ databases: next, filters });
    }
  }

  // Opens databases chosen together in a picker: alone, replacing the loaded ones, or combined or
  // compared with them. Databases opened alone share the chosen [mister] filter, or else the current
  // FILTER, and keep their list section's filter as their own. With `compare`, they are compared with
  // each other instead of combined, under the chosen [mister] filter or the FILTER the user typed.
  async function loadDatabaseSelection(actionCtx, entries, mode, { misterFilter = null, compare = false } = {}) {
    const ctx = startLoad(actionCtx, mode);
    const adding = mode !== 'replace';
    const filterValue = currentFilterValue(ctx);
    const currentFilter = String(filterValue).trim() ? filterValue : null;
    const loadedKeys = findLoadedKeys(entries, ctx.databases);
    // Combining leaves out the selected databases that are already loaded.
    const pending =
      mode === 'compare'
        ? entriesToCompare(entries, ctx.databases)
        : adding
          ? entries.filter((entry) => !loadedKeys.has(entry.key))
          : entries;
    const showProgress = (message) => setState(adding ? { addingMessage: message } : { loadingMessage: message });
    setState({ errorMessage: '' });
    if (adding) {
      clearChoice();
    } else {
      clearLoadedSource();
    }

    if (!pending.length) {
      return;
    }

    const fetching = `Fetching ${pending.length === 1 ? '1 database' : `${pending.length} databases`}...`;
    showProgress(fetching);
    // Waiting for each one, a load that ends reads no more of them.
    const results = await settleWithConcurrency(
      pending,
      SELECTION_FETCH_CONCURRENCY,
      (entry) => whenRead(ctx, readSelectedEntry(entry)),
      (settled) => showProgress(`${fetching} ${settled} of ${pending.length} done.`),
    );

    const { loaded, errors } = collectSelectedDatabases(pending, results);
    const items = [];
    for (const { entry, loadedSource } of loaded) {
      if (entry.dbIdApproximate || loadedSource.inspection.source.sourceKind === 'upload') {
        registerSourceInCatalog(ctx, loadedSource);
      }

      items.push({
        inspection: loadedSource.inspection,
        filterDefaults: buildListEntryFilterDefaults(entry, misterFilter),
        ownFilter: entry.sectionFilter ?? null,
      });
    }

    const duplicateError = ({ inspection: { overview, source } }) =>
      `Another selected database has the db_id ${overview.dbId}, so ${source.sourceLabel} was not opened.`;
    if (mode === 'compare') {
      showProgress('');
      setState({ errorMessage: errors.join(' ') });
      if (items.length) {
        compareWithLoaded(items.map(({ inspection, filterDefaults }) => ({ inspection, filterDefaults })));
      }
      return;
    }

    if (compare && items.length > 1) {
      showProgress('');
      setState({ errorMessage: errors.join(' ') });
      const shared = misterFilter === null ? startComparisonFilters(ctx).shared : { isSet: true, value: misterFilter };
      showComparison(
        items.map(({ inspection, filterDefaults }) => ({ inspection, filterDefaults })),
        startSession(items, shared).filters,
      );
      return;
    }

    if (!adding) {
      showProgress('');
      const sharedFilter = misterFilter ?? currentFilter;
      const session = startSession(items, sharedFilter !== null ? { isSet: true, value: sharedFilter } : UNSET_FILTER);
      setState({ errorMessage: [...errors, ...session.rejected.map(duplicateError)].join(' ') });
      if (session.databases.length === 1) {
        showSingleDatabase(session.databases[0], {
          filter: misterFilter === null ? currentFilter : null,
          preserveFilter: misterFilter === null,
        });
      } else if (session.databases.length) {
        showCombinedSession(session, { pushHistory: true });
      }
      return;
    }

    // Loaded databases with the db_id of a new one stay unless the user replaces them.
    const conflicts = findLoadedDbIdConflicts(refs.databases, items);
    const replaceDbIds = conflicts.length ? await askToReplaceLoaded(conflicts) : new Set();
    showProgress('');
    if (replaceDbIds === null) {
      return;
    }

    const current = refs.databases;
    const session = addDatabasesToSession(
      { databases: current, filters: refs.combinedFilters },
      items,
      refs.filterInput,
      replaceDbIds,
    );
    // A loaded database the user chose to keep is no error.
    const conflictItems = new Set(conflicts.map(({ incoming }) => incoming));
    setState({
      errorMessage: [...errors, ...session.rejected.filter((item) => !conflictItems.has(item)).map(duplicateError)].join(' '),
    });
    if (session.databases.length !== current.length || session.databases.some((database, index) => database !== current[index])) {
      showAddedSession(session);
    }
  }

  // Loads a database chosen in a picker: from its uploaded file, or from its URL (`reload` skips the
  // browser's cached copy).
  function readSelectedEntry(entry, { reload = false } = {}) {
    const upload = entry.file ? { file: entry.file, label: entry.origin } : uploadedFiles.get(entry.dbUrl);
    return upload ? readUploadedFile(upload.file, upload.label) : loadDatabaseSourceUrl(entry.dbUrl, { reload });
  }

  function startRemoteDatabaseLoad(
    actionCtx,
    url,
    { registerInCatalog = false, filterDefaults = NO_FILTER_DEFAULTS, preserveCurrentFilter = false, mode = 'replace' } = {},
  ) {
    const requestedUrl = String(url).trim();
    if (!requestedUrl) {
      return;
    }

    const ctx = startLoad(actionCtx, mode);
    if (mode !== 'replace') {
      setState({ databaseUrl: requestedUrl });
      void loadRemoteSource(ctx, requestedUrl, { registerInCatalog, filterDefaults, mode });
      return;
    }

    queueCurrentFilterForPreservedLoad(ctx, preserveCurrentFilter);
    setState({ databaseUrl: requestedUrl, loadingMessage: `Fetching ${requestedUrl}...`, errorMessage: '' });
    clearLoadedSource();

    window.setTimeout(() => {
      void loadRemoteSource(ctx, requestedUrl, {
        skipPrepare: true,
        registerInCatalog,
        filterDefaults,
        preserveCurrentFilter,
      });
    }, 0);
  }

  /**
   * @param {any} ctx
   * @param {any} loadedSource
   * @param {{ origin?: string, requestedUrl?: string, syncLink?: boolean, visitedUrls?: Set<string>, registerInCatalog?: boolean, filterDefaults?: import('../lib/filterDefaults.js').FilterDefaults, preserveCurrentFilter?: boolean, mode?: string }} [options]
   */
  async function handleLoadedSource(
    ctx,
    loadedSource,
    {
      origin,
      requestedUrl = '',
      syncLink = true,
      visitedUrls = new Set(),
      registerInCatalog = true,
      filterDefaults = NO_FILTER_DEFAULTS,
      preserveCurrentFilter = false,
      mode = 'replace',
    } = {},
  ) {
    const adding = mode !== 'replace';
    if (registerInCatalog) {
      registerSourceInCatalog(ctx, loadedSource);
    }

    if (loadedSource.kind === 'database' && adding) {
      if (mode === 'compare') {
        compareWithLoaded([{ inspection: loadedSource.inspection, filterDefaults }]);
      } else {
        void addDatabase(loadedSource.inspection, filterDefaults);
      }
      clearChoice();
      setState({ choicePickerOpen: false, catalogModalOpen: false });
      return;
    }

    if (loadedSource.kind === 'database') {
      setState({ databases: [{ inspection: loadedSource.inspection, filterDefaults }], compareDialog: null });
      clearChoice();
      setState({ choicePickerOpen: false, catalogModalOpen: false });

      if (origin === 'upload') {
        setState({ databaseUrl: '' });
        writeLinkDatabase('', { pushHistory: true, preserveFilter: preserveCurrentFilter });
      } else {
        const sharedUrl = loadedSource.inspection.source.sourceLabel;
        setState({ databaseUrl: sharedUrl });
        if (syncLink) {
          writeLinkDatabase(sharedUrl, { pushHistory: true, preserveFilter: preserveCurrentFilter });
        }
      }

      return;
    }

    if (loadedSource.entries.length === 1 && adding) {
      // Combining: the entry gets the filter its list gives it, so there is nothing to confirm.
      const [entry] = loadedSource.entries;
      clearChoice();
      setState({ choicePickerOpen: false });
      await loadRemoteSource(ctx, entry.dbUrl, {
        visitedUrls,
        registerInCatalog: false,
        filterDefaults: buildListEntryFilterDefaults(entry, listMisterFilter(loadedSource)),
        mode,
      });
      return;
    }

    if (loadedSource.entries.length === 1) {
      const [entry] = loadedSource.entries;
      const shouldPreserveCurrentFilter = preserveCurrentFilter && !entry.defaultFilterExplicit;
      const loadEntry = (preserveEntryFilter) =>
        loadRemoteSource(ctx, entry.dbUrl, {
          syncLink: origin === 'url' ? syncLink : true,
          visitedUrls,
          registerInCatalog: false,
          filterDefaults: buildListEntryFilterDefaults(entry, listMisterFilter(loadedSource)),
          preserveCurrentFilter: preserveEntryFilter,
        });
      const loadSelectedEntry = (preserveSelectedFilter) => {
        queueCurrentFilterForPreservedLoad(ctx, preserveSelectedFilter);
        void loadEntry(preserveSelectedFilter);
      };

      if (
        maybeConfirmFilterOverride(ctx, {
          nextFilter: entry.defaultFilter || '',
          nextFilterPresent: entry.defaultFilterExplicit,
          onAccept: () => loadSelectedEntry(false),
          onDecline: () => loadSelectedEntry(true),
        })
      ) {
        return;
      }

      clearChoice();
      setState({ choicePickerOpen: false, databaseUrl: entry.dbUrl });
      queueCurrentFilterForPreservedLoad(ctx, shouldPreserveCurrentFilter);
      await loadEntry(shouldPreserveCurrentFilter);
      return;
    }

    if (adding) {
      // The loaded databases stay while the list's databases to open are chosen.
      showListChoice(loadedSource);
      return;
    }

    setState({ databases: [], ...NOT_COMPARING });
    showListChoice(loadedSource);

    if (origin === 'upload') {
      setState({ databaseUrl: '' });
      writeLinkDatabase('', { pushHistory: true, preserveFilter: preserveCurrentFilter });
      return;
    }

    setState({ databaseUrl: requestedUrl });
    if (syncLink) {
      writeLinkDatabase(requestedUrl, { pushHistory: true, preserveFilter: preserveCurrentFilter });
    }
  }

  // Reads an uploaded file. A database gets an object URL, which names it in the catalog so it can be
  // opened again, and the digest of its content, which recognizes the same file later.
  async function readUploadedFile(file, label = file.name) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const loadedSource = await loadDatabaseSourceBytes(bytes, file.name, label);
    if (loadedSource.kind === 'database') {
      loadedSource.inspection.source.sourceUrl = uploadObjectUrl(file, label);
      loadedSource.inspection.source.contentHash = await hashContent(bytes);
    }

    return loadedSource;
  }

  function uploadObjectUrl(file, label) {
    for (const [url, upload] of uploadedFiles) {
      if (upload.file === file) {
        return url;
      }
    }

    const url = URL.createObjectURL(file);
    uploadedFiles.set(url, { file, label });
    return url;
  }

  // Opens one uploaded database file, alone, or combined or compared with the loaded databases.
  async function openLocalDatabase(actionCtx, { file, origin }, mode, misterFilter = null) {
    const ctx = startLoad(actionCtx, mode);
    const adding = mode !== 'replace';
    const showProgress = (message) => setState(adding ? { addingMessage: message } : { loadingMessage: message });
    if (!adding) {
      queueCurrentFilterForPreservedLoad(ctx, true);
      clearLoadedSource();
    }

    setState({ errorMessage: '' });
    showProgress(`Loading ${origin}...`);
    try {
      await handleLoadedSource(ctx, await whenRead(ctx, readUploadedFile(file, origin)), {
        origin: 'upload',
        registerInCatalog: true,
        filterDefaults: buildListEntryFilterDefaults({}, misterFilter),
        preserveCurrentFilter: true,
        mode,
      });
    } catch (error) {
      setState({ errorMessage: error.message });
    } finally {
      showProgress('');
    }
  }

  async function loadFile(actionCtx, file) {
    const ctx = startLoad(actionCtx);
    queueCurrentFilterForPreservedLoad(ctx, true);
    setState({ loadingMessage: `Loading ${file.name}...`, errorMessage: '' });
    clearLoadedSource();

    try {
      await handleLoadedSource(ctx, await whenRead(ctx, readUploadedFile(file)), {
        origin: 'upload',
        registerInCatalog: true,
        preserveCurrentFilter: true,
      });
    } catch (error) {
      setState({ choicePickerOpen: false, errorMessage: error.message });
    } finally {
      setState({ loadingMessage: '' });
    }
  }

  // Opens an upload that was read while databases were loaded, alone or combined with them.
  async function openUploadedSource(actionCtx, loadedSource, mode) {
    const ctx = startLoad(actionCtx, mode);
    if (mode === 'replace') {
      queueCurrentFilterForPreservedLoad(ctx, true);
      clearLoadedSource();
    }

    try {
      await handleLoadedSource(ctx, loadedSource, {
        origin: 'upload',
        registerInCatalog: true,
        preserveCurrentFilter: true,
        mode,
      });
    } catch (error) {
      setState({ errorMessage: error.message });
    }
  }

  // Reads a URL and opens what it holds, for a load that has started. A list with one database opens
  // it as part of the same load.
  async function loadRemoteSource(
    ctx,
    input,
    {
      syncLink = true,
      visitedUrls = new Set(),
      skipPrepare = false,
      registerInCatalog = true,
      filterDefaults = NO_FILTER_DEFAULTS,
      preserveCurrentFilter = false,
      mode = 'replace',
    } = {},
  ) {
    const adding = mode !== 'replace';
    const requestedUrl = String(input).trim();
    if (!requestedUrl) {
      if (skipPrepare) {
        setState({ loadingMessage: '' });
      }
      setState({ errorMessage: 'Enter a URL first.' });
      return;
    }

    const normalizedRequestedUrl = normalizeComparableUrl(requestedUrl);
    if (normalizedRequestedUrl && visitedUrls.has(normalizedRequestedUrl)) {
      if (skipPrepare) {
        setState({ loadingMessage: '' });
      }
      setState({ errorMessage: `Detected a loop while following linked databases from ${requestedUrl}.` });
      return;
    }

    if (adding) {
      setState({ addingMessage: `Fetching ${requestedUrl}...`, errorMessage: '' });
    } else if (!skipPrepare) {
      setState({ loadingMessage: `Fetching ${requestedUrl}...`, errorMessage: '' });
      clearLoadedSource();
    }

    try {
      // A loaded URL compared with itself is fetched afresh, so the browser's cached copy will not do.
      const reload = mode === 'compare' && isLoadedUrl(ctx.databases, requestedUrl);
      const loadedSource = await whenRead(ctx, loadDatabaseSourceUrl(requestedUrl, { reload }));
      await handleLoadedSource(ctx, loadedSource, {
        origin: 'url',
        requestedUrl,
        syncLink,
        visitedUrls: addVisitedUrls(visitedUrls, requestedUrl, loadedSource),
        registerInCatalog,
        filterDefaults,
        preserveCurrentFilter,
        mode,
      });
    } catch (error) {
      setState({ errorMessage: error.message });
    } finally {
      setState(adding ? { addingMessage: '' } : { loadingMessage: '' });
    }
  }

  // Opens a remote source that was fetched while databases were loaded, alone or combined with them.
  async function openFetchedSource(actionCtx, requestedUrl, loadedSource, mode) {
    const ctx = startLoad(actionCtx, mode);
    if (mode === 'replace') {
      queueCurrentFilterForPreservedLoad(ctx, true);
      clearLoadedSource();
    }

    try {
      await handleLoadedSource(ctx, loadedSource, {
        origin: 'url',
        requestedUrl,
        visitedUrls: addVisitedUrls(new Set(), requestedUrl, loadedSource),
        registerInCatalog: true,
        preserveCurrentFilter: mode === 'replace',
        mode,
      });
    } catch (error) {
      setState({ errorMessage: error.message });
    }
  }

  // The Fetch card: opens the URL in its box.
  function loadUrl(ctx) {
    const requestedUrl = String(ctx.databaseUrl).trim();
    if (!requestedUrl) {
      setState({ errorMessage: 'Enter a URL first.' });
      return;
    }

    if (!ctx.databases.length) {
      const loadCtx = startLoad(ctx);
      queueCurrentFilterForPreservedLoad(loadCtx, true);
      void loadRemoteSource(loadCtx, requestedUrl, { preserveCurrentFilter: true });
      return;
    }

    // A loaded URL fetched again is a reload, so the browser's cached copy will not do.
    const reload = isLoadedUrl(ctx.databases, requestedUrl);
    void readSourceThenAsk(
      ctx,
      `Fetching ${requestedUrl}...`,
      () => loadDatabaseSourceUrl(requestedUrl, { reload }),
      (loadedSource, mode) => openFetchedSource(ctx, requestedUrl, loadedSource, mode),
    );
  }

  // Opens one entry of a database list, under the chosen [mister] filter (or none).
  function loadIniEntry(ctx, entry, { misterFilter = null, mode = 'replace' } = {}) {
    if (!entry?.dbUrl) {
      return;
    }

    const filterDefaults = buildListEntryFilterDefaults(entry, misterFilter);
    if (mode !== 'replace') {
      clearChoice();
      void loadRemoteSource(startLoad(ctx, mode), entry.dbUrl, { registerInCatalog: false, filterDefaults, mode });
      return;
    }

    const loadEntry = (preserveCurrentFilter) =>
      startRemoteDatabaseLoad(ctx, entry.dbUrl, { registerInCatalog: false, filterDefaults, preserveCurrentFilter });

    if (
      maybeConfirmFilterOverride(ctx, {
        nextFilter: filterDefaults.sourceDefaultFilter,
        nextFilterPresent: entry.defaultFilterExplicit,
        onAccept: () => loadEntry(false),
        onDecline: () => loadEntry(true),
      })
    ) {
      return;
    }

    loadEntry(!entry.defaultFilterExplicit);
  }

  // Opens databases chosen in a picker. It asks whether to combine only when a loaded database is
  // not part of the selection, since opening the selection alone would close that database.
  function requestSelectionLoad(ctx, entries, start) {
    if (selectionIncludesLoadedDatabases(entries, ctx.databases)) {
      start('replace');
      return;
    }

    requestLoad(ctx, start, entries.length);
  }

  function openCatalogSelection(ctx, entries) {
    requestSelectionLoad(ctx, entries, (mode) => {
      if (entries.length === 1) {
        const [entry] = entries;
        // An uploaded database is opened again from its file.
        const upload = uploadedFiles.get(entry.dbUrl);
        if (upload) {
          void openLocalDatabase(ctx, { file: upload.file, origin: upload.label }, mode);
          return;
        }

        startRemoteDatabaseLoad(ctx, entry.dbUrl, {
          registerInCatalog: Boolean(entry.dbIdApproximate),
          preserveCurrentFilter: true,
          mode,
        });
        return;
      }

      void loadDatabaseSelection(ctx, entries, mode);
    });
  }

  // Compares databases chosen in the catalog with each other, in place of the loaded ones.
  function openCatalogComparison(ctx, entries) {
    void loadDatabaseSelection(ctx, entries, 'replace', { compare: true });
  }

  // Uploads whose databases open leave the Upload card.
  function clearOpenedUploads(entries) {
    const offered = new Set(describeStagedUploads(state.uploads).offer.entries.map(({ key }) => key));
    if (entries.some(({ key }) => offered.has(key))) {
      setState({ uploads: [] });
    }
  }

  // Opens databases chosen from a database list or from uploaded files.
  function openChoiceSelection(ctx, entries, { misterFilter }) {
    requestSelectionLoad(ctx, entries, (mode) => {
      clearOpenedUploads(entries);
      if (entries.length === 1) {
        const [entry] = entries;
        if (entry.file) {
          void openLocalDatabase(ctx, entry, mode, misterFilter);
        } else {
          loadIniEntry(ctx, entry, { misterFilter, mode });
        }
        return;
      }

      void loadDatabaseSelection(ctx, entries, mode, { misterFilter });
    });
  }

  // Compares databases chosen from a database list or from uploaded files with each other, in place
  // of the loaded ones.
  function openChoiceComparison(ctx, entries, { misterFilter }) {
    clearOpenedUploads(entries);
    void loadDatabaseSelection(ctx, entries, 'replace', { misterFilter, compare: true });
  }

  // Compare, under the uploads: compares the databases found in them, without choosing any.
  function compareUploads(ctx) {
    const { compare, offer } = describeStagedUploads(committed.uploads, { maxCompared });
    if (!compare) {
      return;
    }

    for (const list of offer.lists) {
      registerSourceInCatalog(ctx, list);
    }
    const choice = buildUploadChoice(offer);
    openChoiceComparison(ctx, choice.entries, { misterFilter: chosenMisterFilter(choice, firstMisterKey(choice)) });
  }

  // Compare, in the overview of what is loaded: databases that are combined are compared at once, and
  // the others to compare one with, or to add to a comparison, are chosen in the Compare dialog.
  function compareLoaded() {
    if (selectIsCombined(committed) && canCompareCount(committed.databases.length, maxCompared)) {
      showComparison(committed.databases, committed.combinedFilters);
    } else {
      openCompareDialog();
    }
  }

  // The Compare dialog, with the loaded databases in the first places. While there are fewer than two,
  // the page's link says it is open, so it can be shared, even with none.
  function openCompareDialog() {
    const { databases } = state;
    if (databases.length >= maxCompared) {
      return;
    }

    const items = databases.map((database) => createCompareItem({ label: database.inspection.source.sourceLabel, database }));
    setState({ compareDialog: { items, url: '', source: null, error: '' } });
    if (databases.length < 2) {
      writeLinkCompareDialog(true);
    }
  }

  // Closing it leaves the page as it was.
  function closeCompareDialog() {
    if (!state.compareDialog) {
      return;
    }

    setState({ compareDialog: null });
    if (state.databases.length < 2) {
      writeLinkCompareDialog(false);
    }
  }

  function updateCompareDialog(update) {
    setState(({ compareDialog }) => (compareDialog ? { compareDialog: { ...compareDialog, ...update(compareDialog) } } : {}));
  }

  /** @returns {import('../lib/compareDialog.js').CompareItem} */
  function createCompareItem({ label, entry = null, database = null, replaced = null }) {
    compareItemCount += 1;
    return { id: compareItemCount, label, entry, database, replaced };
  }

  // Reads a database into the dialog's next place or, when all are taken, into the last one, whose
  // database is back if this one cannot be read. What arrives once its place is gone (its database
  // was removed or replaced, or the dialog closed) is forgotten. A list, or files, offer their
  // databases instead. Tells whether it could be read.
  async function readIntoCompareDialog({ label, entry = null, misterFilter = null, visitedUrls = new Set(), replaced = null }, read) {
    const before = state.compareDialog.items;
    const item = createCompareItem({ label, entry, replaced: before.length < maxCompared ? replaced : before.at(-1) });
    updateCompareDialog(() => ({ items: [...before.slice(0, maxCompared - 1), item], error: '' }));
    let loadedSource = null;
    let error = '';
    try {
      loadedSource = await read();
    } catch ({ message }) {
      error = message.includes(label) ? message : `${label}: ${message}`;
    }

    const items = state.compareDialog?.items ?? [];
    const others = items.filter(({ id }) => id !== item.id);
    if (others.length === items.length) {
      return false;
    }

    if (loadedSource?.kind === 'database') {
      const { inspection } = loadedSource;
      // A database of the catalog is there already, unless its db_id was a guess.
      if (!entry?.dbId || entry.dbIdApproximate || inspection.source.sourceKind === 'upload') {
        registerSourceInCatalog(makeCtx(), loadedSource);
      }
      const database = { inspection, filterDefaults: buildListEntryFilterDefaults(entry ?? {}, misterFilter) };
      updateCompareDialog((dialog) => ({
        items: dialog.items.map((other) => (other.id === item.id ? { ...item, database, replaced: null } : other)),
      }));
      return true;
    }

    // The databases not chosen yet take the empty places when there is one for each; else they are
    // listed, to choose among them.
    const chosen = others.flatMap(({ database }) => database ?? []);
    const joining = loadedSource?.entries.length ? entriesToCompare(loadedSource.entries, chosen) : [];
    if (joining.length && joining.length <= maxCompared - others.length) {
      updateCompareDialog(() => ({ items: others }));
      const visited = addVisitedUrls(visitedUrls, entry?.dbUrl, loadedSource);
      joining.forEach((next, index) => {
        void chooseToCompare(next, {
          misterFilter: loadedSource.misterFilter,
          visitedUrls: visited,
          replaced: index === joining.length - 1 ? item.replaced : null,
        });
      });
      return true;
    }

    updateCompareDialog((dialog) => ({
      items: dialog.items.flatMap((other) => (other.id !== item.id ? other : item.replaced?.database ? item.replaced : [])),
      ...(joining.length
        ? { source: { label, entries: loadedSource.entries, misterFilter: loadedSource.misterFilter } }
        : { error: [dialog.error, error || `No databases found in ${label}.`].filter(Boolean).join(' ') }),
    }));
    return Boolean(joining.length);
  }

  // What a URL or a file holds, for the dialog: a list says which [mister] filter it sets, and joins
  // the catalog.
  function describeSourceToCompare(loadedSource) {
    if (loadedSource.kind === 'database') {
      return loadedSource;
    }

    registerSourceInCatalog(makeCtx(), loadedSource);
    return { ...loadedSource, misterFilter: listMisterFilter(loadedSource) };
  }

  // Reads the database of an entry (of the catalog, or of a list or files offered) into the dialog. One
  // that is there already is compared with what its URL holds now, so the browser's cached copy will
  // not do.
  function chooseToCompare(entry, { misterFilter = null, visitedUrls = new Set(), replaced = null } = {}) {
    const url = normalizeComparableUrl(entry.dbUrl);
    const reload = isLoadedUrl(refs.databases.concat(state.compareDialog.items.flatMap(({ database }) => database ?? [])), entry.dbUrl);
    // An uploaded database of the catalog has the address of its file.
    const label = entry.origin ?? uploadedFiles.get(entry.dbUrl)?.label ?? entry.dbUrl;
    return readIntoCompareDialog({ label, entry, misterFilter, visitedUrls, replaced }, async () => {
      if (url && visitedUrls.has(url)) {
        throw new Error(`Detected a loop while following linked databases from ${entry.dbUrl}.`);
      }
      return describeSourceToCompare(await readSelectedEntry(entry, { reload }));
    });
  }

  // An entry of the dialog's list: chosen, or taken out when it is there.
  function toggleCompareEntry(entry) {
    const { items, source } = state.compareDialog;
    const chosen = findChosenItem(items, entry);
    if (chosen) {
      removeCompareItem(chosen.id);
    } else {
      void chooseToCompare(entry, { misterFilter: source?.misterFilter ?? null });
    }
  }

  // The URL in the dialog's box, which stays there until it could be read.
  async function addCompareUrl() {
    const dbUrl = state.compareDialog.url.trim();
    if (dbUrl && (await chooseToCompare({ dbUrl }))) {
      updateCompareDialog(({ url }) => (url.trim() === dbUrl ? { url: '' } : {}));
    }
  }

  // Files chosen in the dialog, or files and folders dropped on it. One file is opened whatever it
  // holds, or says why it cannot be; several, and folders, offer the databases found in them.
  function addCompareUploads(sources) {
    if (!sources.length) {
      return;
    }

    const label = sources.length === 1 ? sources[0].name : countOf(sources.length, 'item');
    void readIntoCompareDialog({ label }, async () => {
      const records = [];
      for (const source of sources) {
        records.push(...(await readUploadSource(source)).records);
      }
      if (sources.length === 1 && sources[0].kind === 'file') {
        return describeSourceToCompare(await readUploadedFile(records[0].file));
      }

      const { entries, lists, misterOptions } = offerUploads(records);
      for (const list of lists) {
        registerSourceInCatalog(makeCtx(), list);
      }
      return { kind: 'uploads', source: { sourceLabel: label }, entries, misterFilter: misterOptions[0]?.filter ?? null };
    });
  }

  function removeCompareItem(id) {
    updateCompareDialog(({ items }) => ({ items: items.filter((item) => item.id !== id), error: '' }));
  }

  // Compare, in the dialog: the databases in its places, in their order, under the FILTER the user
  // typed. Back returns to the dialog.
  function compareChosen() {
    const items = state.compareDialog?.items ?? [];
    if (!describeCompareStatus(items, maxCompared).ready) {
      return;
    }

    const databases = items.map(({ database }) => database);
    const loaded = { databases: refs.databases, filterInput: refs.filterInput, combinedFilters: refs.combinedFilters };
    const joining = databases.filter((database) => !refs.databases.includes(database));
    endLoads();
    clearChoice();
    setState({ errorMessage: '' });
    showComparison(databases, startComparisonFilters(loaded, joining), { show: state.compare ?? 'differences' });
  }

  // Combines the compared databases, under their FILTER and the own filters they had. Databases with
  // the same db_id cannot be combined.
  function combineCompared() {
    const { databases, combinedFilters } = committed;
    if (selectIsComparing(committed) && haveDistinctDbIds(databases)) {
      showCombinedSession({ databases, filters: combinedFilters }, { pushHistory: true });
    }
  }

  // Shows the compared databases the other way around: what was missing from the first is now extra.
  function swapCompared() {
    const { databases, compare, combinedFilters } = committed;
    if (selectIsComparing(committed)) {
      showComparison([...databases].reverse(), combinedFilters, { show: compare, pushHistory: false });
    }
  }

  // Closes one of the compared databases: the others stay compared, or the only one left shows alone.
  function removeCompared(index) {
    const { databases, compare, combinedFilters } = committed;
    if (selectIsComparing(committed)) {
      showComparison(databases.filter((_, position) => position !== index), combinedFilters, { show: compare });
    }
  }

  // Opens a link: the page's own, or the one Back, Forward or the address bar brought. A link ends the
  // loads in progress, even one that names no database: the page shows what its address says.
  //
  // A link written by hand can name databases of the catalog by their db_id rather than their URL
  // (#db=jtcores). Once the catalog has loaded, each becomes the URL of the first database of the
  // catalog with that db_id, ignoring letter case, in the link too, without a new history entry:
  // the page writes links with URLs only. Then `open` opens the link, unless it changed meanwhile
  // (another link was opened, or the page opened something else). A db_id the catalog does not
  // have stays, and fails to open (missingDbIdMessage).
  function openLink(link, open) {
    const ctx = startLoad(INITIAL_CTX);
    const dbIds = link.databases.filter(isLinkedDbId);
    if (!dbIds.length) {
      open(ctx, link);
      return;
    }

    void openLinkDbIds(ctx, link, dbIds, open);
  }

  async function openLinkDbIds(ctx, link, dbIds, open) {
    setState({ loadingMessage: `Finding ${dbIds.length === 1 ? dbIds[0] : `${dbIds.length} databases`} in the catalog...` });
    await whenRead(ctx, loadRuntimeCatalog());
    setState({ loadingMessage: '' });
    const { databases } = readLink();
    if (databases.length !== link.databases.length || databases.some((value, index) => value !== link.databases[index])) {
      return;
    }

    const { entries } = state.runtimeCatalog;
    writeLinkDatabases(databases.map((value) => (isLinkedDbId(value) && findCatalogDatabaseUrl(entries, value)) || value));
    const resolved = readLink();
    setState({ databaseUrl: linkedDatabaseUrl(resolved) });
    // What was read meanwhile was to be added to the databases that the link now takes the place of.
    open(startLoad(ctx), resolved);
  }

  // A db_id left in a link is one the catalog does not have.
  function missingDbIdMessage(dbId) {
    return state.runtimeCatalog.status === 'error'
      ? `The catalog could not be loaded, so the database with db_id ${dbId} could not be found.`
      : `The catalog has no database with db_id ${dbId}.`;
  }

  // Reads one of the databases a link combines or compares.
  async function readLinkedDatabase(url) {
    if (isLinkedDbId(url)) {
      throw new Error(missingDbIdMessage(url));
    }

    return loadDatabaseSourceUrl(url);
  }

  // Opens the database a link shows alone and, once it is loaded, with `compare`, the dialog that
  // chooses what to compare it with, unless it was opened and closed meanwhile.
  async function loadLinkedDatabase(ctx, url, compare) {
    if (isLinkedDbId(url)) {
      // As a database that cannot be loaded.
      clearLoadedSource();
      setState({ errorMessage: missingDbIdMessage(url) });
      return;
    }

    await loadRemoteSource(ctx, url, { syncLink: false });
    if (compare && readLink().compare && state.databases.length === 1) {
      openCompareDialog();
    }
  }

  // Back/forward navigation: opens what the link names, as when the page was first opened.
  function handlePopState() {
    setState({ compareDialog: null });
    openLink(readLink(), openNavigatedLink);
  }

  function openNavigatedLink(ctx, link) {
    if (isCombinedLink(link)) {
      void loadLinkedSession(ctx, link);
      return;
    }

    const sharedDatabaseUrl = linkedDatabaseUrl(link);
    setState({
      databaseUrl: sharedDatabaseUrl,
      filterInput: link.filter.value,
      debouncedFilterInput: link.filter.value,
      errorMessage: link.error,
    });

    if (sharedDatabaseUrl) {
      void loadLinkedDatabase(ctx, sharedDatabaseUrl, link.compare);
      return;
    }

    if (refs.iniSource?.source?.sourceKind === 'url') {
      setState({ iniSource: null });
    }

    if (refs.databases.length > 1 || refs.inspection?.source?.sourceKind === 'url') {
      setState({
        databases: [],
        ...NOT_COMPARING,
        combinedFilters: NO_COMBINED_FILTERS,
        debouncedCombinedFilters: NO_COMBINED_FILTERS,
      });
    }

    if (link.compare) {
      openCompareDialog();
    }
  }

  // Opens what a shared link names, once.
  function loadSharedDatabase() {
    const link = readLink();
    if (link.error) {
      setState({ errorMessage: link.error });
    }

    openLink(link, openSharedLink);
  }

  function openSharedLink(ctx, link) {
    if (isCombinedLink(link)) {
      void loadLinkedSession(ctx, link);
      return;
    }

    const sharedDatabaseUrl = linkedDatabaseUrl(link);
    if (sharedDatabaseUrl) {
      void loadLinkedDatabase(ctx, sharedDatabaseUrl, link.compare);
    } else if (link.compare) {
      openCompareDialog();
    }
  }

  // Known databases fetched at runtime from the Update_All and MultiDatabases sources, once: a
  // link's db_ids wait for them.
  function loadRuntimeCatalog() {
    runtimeCatalogLoad ??= (async () => {
      try {
        const entries = await loadRuntimeDatabaseCatalog();
        setState({ runtimeCatalog: { entries, status: 'ready', error: '' } });
      } catch (loadError) {
        setState({ runtimeCatalog: { entries: [], status: 'error', error: loadError.message } });
      }
    })();
    return runtimeCatalogLoad;
  }

  // Starts the model on the page, after the reactions of the first render: a shared link opens, and
  // the catalog loads (after the link, so its request starts first, unless the link waits for the
  // catalog to find its db_ids). Returns what stops it: back and forward navigation are no longer
  // followed, and uploads' object URLs are released.
  function connect() {
    if (!started) {
      started = true;
      loadSharedDatabase();
      void loadRuntimeCatalog();
    }

    if (!connected) {
      connected = true;
      window.addEventListener('popstate', handlePopState);
    }

    return () => {
      connected = false;
      window.removeEventListener('popstate', handlePopState);
      for (const url of uploadedFiles.keys()) {
        URL.revokeObjectURL(url);
      }
      uploadedFiles.clear();
    };
  }

  // A database's own filter starts as the filter it gets now.
  function addOwnFilter(dbId) {
    const database = selectIsCombined(committed)
      ? committed.databases.find(({ inspection }) => inspection.overview.dbId === dbId)
      : null;
    const effectiveFilter = database
      ? resolveDownloaderFilter(downloaderFilterInputs(committed.debouncedCombinedFilters, database.inspection))
      : '';
    setState((current) => ({
      combinedFilters: { ...current.combinedFilters, overrides: { ...current.combinedFilters.overrides, [dbId]: effectiveFilter } },
    }));
  }

  function removeOwnFilter(dbId) {
    setState((current) => {
      const { [dbId]: removed, ...overrides } = current.combinedFilters.overrides;
      return { combinedFilters: { ...current.combinedFilters, overrides } };
    });
  }

  return {
    maxCompared,
    getState,
    subscribe,
    commit,
    runReactions,
    connect,
    answerPrompt,
    escape,
    clearDatabases,
    setDatabaseUrl: (databaseUrl) => setState({ databaseUrl }),
    loadUrl: () => loadUrl(makeCtx()),
    addDrop: (drop) => addUploads(sourcesFromDrop(drop)),
    addChosenFiles: (files) => addUploads(sourcesFromChosenFiles(files)),
    removeUpload,
    clearUploads: () => setState({ uploads: [] }),
    openUploads: () => openUploads(makeCtx()),
    compareUploads: () => compareUploads(makeCtx()),
    openCatalog: () => setState({ catalogModalOpen: true }),
    closeCatalog: () => setState({ catalogModalOpen: false }),
    openCatalogSelection: (entries) => openCatalogSelection(makeCtx(), entries),
    openCatalogComparison: (entries) => openCatalogComparison(makeCtx(), entries),
    openChoicePicker: () => setState({ choicePickerOpen: true }),
    closeChoicePicker,
    openChoiceSelection: (entries, options) => openChoiceSelection(makeCtx(), entries, options),
    openChoiceComparison: (entries, options) => openChoiceComparison(makeCtx(), entries, options),
    compareLoaded,
    openCompareDialog,
    closeCompareDialog,
    toggleCompareEntry,
    setCompareUrl: (url) => updateCompareDialog(() => ({ url })),
    addCompareUrl: () => void addCompareUrl(),
    addCompareFiles: (files) => addCompareUploads(sourcesFromChosenFiles(files)),
    addCompareDrop: (drop) => addCompareUploads(sourcesFromDrop(drop)),
    showCompareCatalog: () => updateCompareDialog(() => ({ source: null })),
    removeCompareItem,
    compareChosen,
    showComparedDifferences: (only) =>
      setState((current) => (selectIsComparing(current) ? { compare: only ? 'differences' : 'all' } : {})),
    combineCompared,
    swapCompared,
    removeCompared,
    setFilterInput: (filterInput) => setState({ filterInput }),
    resetFilter: () => setState({ filterInput: selectEffectiveDefaultFilter(committed) }),
    setSharedFilter: (value) =>
      setState((current) => ({ combinedFilters: { ...current.combinedFilters, shared: { isSet: true, value } } })),
    resetSharedFilter: () => setState((current) => ({ combinedFilters: { ...current.combinedFilters, shared: UNSET_FILTER } })),
    setOwnFilter: (dbId, value) =>
      setState((current) => ({
        combinedFilters: { ...current.combinedFilters, overrides: { ...current.combinedFilters.overrides, [dbId]: value } },
      })),
    addOwnFilter,
    removeOwnFilter,
  };
}
