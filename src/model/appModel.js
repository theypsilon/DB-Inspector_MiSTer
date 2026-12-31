import {
  loadDatabaseSourceBytes,
  loadDatabaseSourceUrl,
  loadRuntimeDatabaseCatalog,
  normalizeComparableUrl,
} from '../lib/database.js';
import {
  addVisitedUrls,
  createCatalogEntriesFromLoadedSource,
  findCatalogDatabaseUrl,
  mergeCustomCatalogEntries,
} from '../lib/catalog.js';
import { buildComparisonLink } from '../lib/compare.js';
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
  filtersOf,
  findLoadedDbIdConflicts,
  haveDistinctDbIds,
  startSession,
  withOwnFilter,
} from '../lib/combinedFilters.js';
import {
  buildUploadChoice,
  collectLinkedDatabases,
  collectSelectedDatabases,
  countOf,
  databasesIncludeLoaded,
  findLoadedKeys,
  isLoadedUrl,
  isReloadOf,
  selectionIncludesLoadedDatabases,
} from '../lib/selection.js';
import { chosenMisterFilter, firstMisterKey } from '../lib/pickerSelection.js';
import {
  describeStagedUploads,
  hashContent,
  readUploadSource,
  sourcesFromChosenFiles,
  sourcesFromDrop,
} from '../lib/uploads.js';
import {
  EMPTY_LINK,
  isCombinedLink,
  isLinkedDbId,
  isSameLink,
  linkedDatabaseUrl,
  onLinkWritten,
  openStartPage,
  pushLink,
  readLink,
  rewriteOldLink,
  writeLinkDatabase,
  writeLinkDatabases,
  writeLinkFilter,
  writeLinkSession,
} from '../lib/urlState.js';
import { FILTER_INPUT_DEBOUNCE_MS, settleWithConcurrency } from '../lib/utils.js';
import { NOTHING_COMPARED, createCompareTool, openedByLink } from './compareTool.js';
import {
  selectChoice,
  selectEffectiveDefaultFilter,
  selectInspection,
  selectInspectionKeyBase,
  selectIsCombined,
} from './selectors.js';

/** @import { CatalogSource } from '../lib/catalog.js' */
/** @import { CombinedFilters, LoadedConflict, Session, SessionDatabase } from '../lib/combinedFilters.js' */
/** @import { CatalogEntry, Inspection, LoadedList, LoadedSource } from '../lib/database.js' */
/** @import { FilterDefaults } from '../lib/filterDefaults.js' */
/** @import { FilterSyncEvent } from '../lib/filterSync.js' */
/** @import { Choice, ChoiceEntry } from '../lib/selection.js' */
/** @import { Drop, StagedUpload, UploadResult, UploadSource } from '../lib/uploads.js' */
/** @import { Link } from '../lib/urlState.js' */
/** @import { CompareState, LoadedInInspector } from './compareTool.js' */

/** The page's two tools: the inspector and Compare. @typedef {'inspect' | 'compare'} Tool */
/** What a load does with the loaded databases (see createAppModel). @typedef {'replace' | 'add'} LoadMode */

/**
 * What the inspector holds. NOTHING_INSPECTED says what each is for.
 * @typedef {object} Inspected
 * @property {string} databaseUrl
 * @property {string} loadingMessage
 * @property {string} addingMessage
 * @property {string} errorMessage
 * @property {SessionDatabase[]} databases
 * @property {string} filterInput
 * @property {string} debouncedFilterInput
 * @property {CombinedFilters} combinedFilters
 * @property {CombinedFilters} debouncedCombinedFilters
 * @property {LoadedList | null} iniSource
 * @property {Choice | null} uploadChoice
 * @property {boolean} choicePickerOpen
 * @property {StagedUpload[]} uploads
 * @property {boolean} catalogModalOpen
 */

/**
 * What the app holds: what the inspector does, and the rest. initialState says what each is for.
 * @typedef {Inspected & {
 *   tool: Tool,
 *   arrivals: number,
 *   compare: CompareState,
 *   customCatalogOptions: CatalogEntry[],
 *   runtimeCatalog: { entries: CatalogEntry[], status: 'loading' | 'ready' | 'error', error: string },
 *   prompt: Prompt | null,
 * }} AppState
 */
/**
 * What changes of it, or how to tell from what it is.
 * @typedef {Partial<AppState> | ((current: AppState) => Partial<AppState>)} StateUpdate
 */

/**
 * A question to the user: how to open databases while others are loaded, whether an entry's own filter
 * replaces FILTER, which loaded databases to replace with others that have their db_id, or whether to
 * clear the tool.
 * @typedef {{ kind: 'loadMode', incomingCount: number, compared?: boolean }
 *   | { kind: 'filterOverride', currentFilter: string, nextFilter: string }
 *   | { kind: 'replaceLoaded', conflicts: LoadedConflict[] }
 *   | { kind: 'clearDatabases' }} Question
 */
/** The question waiting for an answer. @typedef {Question & { id: number }} Prompt */

/**
 * What each question can be answered.
 * @typedef {object} Answers
 * @property {LoadMode | null} loadMode null when it is cancelled.
 * @property {boolean} filterOverride
 * @property {Set<string> | 'compare' | null} replaceLoaded The db_ids to replace (see askToReplaceLoaded).
 * @property {boolean | null} clearDatabases
 */
/** @typedef {Answers[keyof Answers]} Answer */

/**
 * What an action of the inspector starts from (see createAppModel).
 * @typedef {{ tool: Tool } & LoadedInInspector & Pick<Inspected, 'databaseUrl'>} ActionCtx
 */
/** That of an action that loads something, with the number of its load (see startLoad). @typedef {ActionCtx & { load: number }} LoadCtx */
/** Opens a link in one of the tools. @typedef {(ctx: LoadCtx, link: ReturnType<typeof readLink>) => void} LinkOpener */

/**
 * What runs when a render changes what `deps` picks; what it returns runs before the next time (see createAppModel).
 * @typedef {{ deps: (state: AppState) => unknown[], run: (state: AppState) => (() => void) | void }} Reaction
 */

// How many databases chosen together are fetched at the same time.
const SELECTION_FETCH_CONCURRENCY = 6;

/**
 * What a question to the user answers when it is dismissed (Escape, or a click outside it).
 * @param {Prompt} prompt
 * @returns {Answer}
 */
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

/** What the inspector holds on the start page. @type {Readonly<Inspected>} */
const NOTHING_INSPECTED = Object.freeze({
  // The URL box of the Fetch card.
  databaseUrl: '',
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
  // A database list, or uploaded files, whose databases are being chosen.
  iniSource: null,
  uploadChoice: null,
  choicePickerOpen: false,
  // Files and folders chosen or dropped, waiting in the Upload card to be opened (see addUploads).
  uploads: [],
  catalogModalOpen: false,
});

/** @returns {AppState} */
function initialState() {
  const link = readLink();
  return {
    // The tool the page shows, 'inspect' or 'compare'. Each keeps what it holds while the other shows.
    tool: link.compare ? 'compare' : 'inspect',
    // How many times an action showed something new in a tool, which starts at the top of the page. (The
    // switch, Back and Forward return to where the page was.)
    arrivals: 0,
    ...NOTHING_INSPECTED,
    databaseUrl: linkedDatabaseUrl(link),
    // What Compare holds (see compareTool.js).
    compare: openedByLink(link),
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
// The page has two tools, and shows one at a time: the inspector, whose flows are here, and Compare
// (compareTool.js). Each holds databases, loads and a link of its own: the page's link is that of
// the tool it shows, and the other's comes back with it (see showTool).
//
// The view follows the state through `subscribe` and reports each render it commits: `commit(state)`
// when the render lands (a layout effect) and `runReactions(state)` with its effects (a passive
// effect). Reactions run there, as the view's effects did, so their changes render together with
// the view's own.
//
// A user action of the inspector starts from the last committed render, its `ctx` ({ databases,
// filterInput, combinedFilters, databaseUrl }), as the view's handlers read the render that created
// them; back/forward navigation and shared links start from the first one, INITIAL_CTX (an empty
// FILTER). What an action reads after it waited (the databases it combines with, FILTER) comes from
// `refs`, which follow the renders with the effects and which showing databases updates at once.
//
// Loads have a mode: 'replace' shows what they open instead of the loaded databases, and 'add'
// combines it with them. What was opened last decides what a tool shows, however long what was
// opened before it takes to arrive (see startLoad).
export function createAppModel() {
  rewriteOldLink();
  let state = initialState();
  let committed = state;
  /** @type {Readonly<ActionCtx>} */
  const INITIAL_CTX = Object.freeze({
    tool: 'inspect',
    databases: state.databases,
    filterInput: state.filterInput,
    combinedFilters: state.combinedFilters,
    databaseUrl: state.databaseUrl,
  });
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** @type {LoadedInInspector & { inspection: Inspection | null, iniSource: LoadedList | null }} */
  const refs = {
    inspection: null,
    databases: state.databases,
    filterInput: state.filterInput,
    combinedFilters: state.combinedFilters,
    iniSource: state.iniSource,
  };
  let filterSync = INITIAL_FILTER_SYNC;
  // Uploaded database files by the object URL that names them in the catalog: { file, label }.
  /** @type {Map<string, { file: File, label: string }>} */
  const uploadedFiles = new Map();
  /** @type {{ prompt: Prompt, onAnswer: (answer: Answer) => void } | null} */
  let pendingPrompt = null;
  let promptCount = 0;
  // The number of the last load that replaced what each tool shows (see startLoad).
  const lastLoad = { inspect: 0, compare: 0 };
  // What arrived for a tool while the page showed the other one (see onceShown).
  /** @type {Record<Tool, (() => void)[]>} */
  const arrived = { inspect: [], compare: [] };
  // The last link of each tool: the page's, for the one it shows.
  /** @type {Record<Tool, Link>} */
  const links = { inspect: EMPTY_LINK, compare: { ...EMPTY_LINK, compare: 'differences' }, [state.tool]: readLink() };
  // The runtime catalog's load, once started.
  /** @type {Promise<void> | null} */
  let runtimeCatalogLoad = null;
  // The last upload's number, and whether uploads are being read.
  let uploadCount = 0;
  let readingUploads = false;
  let started = false;
  let connected = false;
  const compare = createCompareTool({
    getState,
    setState,
    showTool,
    endLoads,
    whenRead,
    whenShown,
    showFromTop,
    addToCatalog: registerSourceInCatalog,
    readEntry: readSelectedEntry,
    readLinked: readLinkedDatabase,
    readFile: readUploadedFile,
    nameUpload: (url) => uploadedFiles.get(url)?.label,
  });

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

  /** @param {StateUpdate} update */
  function setState(update) {
    const changes = typeof update === 'function' ? update(state) : update;
    if (/** @type {(keyof AppState)[]} */ (Object.keys(changes)).every((key) => Object.is(state[key], changes[key]))) {
      return;
    }

    state = { ...state, ...changes };
    for (const listener of listeners) {
      listener();
    }
  }

  /** The render the view committed last: what user actions start from. @param {AppState} snapshot */
  function commit(snapshot) {
    committed = snapshot;
  }

  /** @returns {ActionCtx} */
  function makeCtx() {
    return {
      tool: 'inspect',
      databases: committed.databases,
      filterInput: committed.filterInput,
      combinedFilters: committed.combinedFilters,
      databaseUrl: committed.databaseUrl,
    };
  }

  /** What the inspector has loaded, with its FILTER, for Compare to start with. @returns {LoadedInInspector} */
  function loadedInInspector() {
    return { databases: refs.databases, filterInput: refs.filterInput, combinedFilters: refs.combinedFilters };
  }

  /** @param {FilterSyncEvent} event */
  function updateFilterSync(event) {
    const result = reduceFilterSync(filterSync, event);
    filterSync = result.state;
    return result.filterToApply;
  }

  // Reactions run after each committed render, as the view's effects did: in order, each only when
  // its dependencies changed, reading that render's state. Their changes render next. `refs` follow
  // the renders; FILTER reacts to a new source and settles after a pause; and the address follows
  // FILTER and the combined or compared databases of the tool the page shows.
  /** @type {Reaction[]} */
  const reactions = [
    { deps: (s) => [selectInspection(s)], run: (s) => void (refs.inspection = selectInspection(s)) },
    { deps: (s) => [s.databases], run: (s) => void (refs.databases = s.databases) },
    { deps: (s) => [s.filterInput], run: (s) => void (refs.filterInput = s.filterInput) },
    { deps: (s) => [s.combinedFilters], run: (s) => void (refs.combinedFilters = s.combinedFilters) },
    {
      // A new source (or a new default filter) resets FILTER.
      deps: (s) => [selectEffectiveDefaultFilter(s), selectInspectionKeyBase(s)],
      run: (s) => {
        const linkFilter = links.inspect.filter;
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
      deps: (s) => [selectEffectiveDefaultFilter(s), selectInspection(s), s.debouncedFilterInput, s.tool],
      run: (s) => {
        const inspection = selectInspection(s);
        if (state.tool !== 'inspect' || !inspection || !filterSync.urlWritesEnabled) {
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
      deps: (s) => [selectIsCombined(s), s.databases, s.debouncedCombinedFilters, s.tool],
      run: (s) => {
        if (state.tool === 'inspect' && selectIsCombined(s)) {
          writeLinkSession(buildCombinedLink(s.databases, s.debouncedCombinedFilters));
        }
      },
    },
    {
      deps: (s) => [s.compare.filters, s.compare.debouncedFilters],
      run: ({ compare: { filters, debouncedFilters } }) => {
        if (filters === debouncedFilters) {
          return undefined;
        }

        const timeoutId = window.setTimeout(() => {
          setState((current) => ({ compare: { ...current.compare, debouncedFilters: filters } }));
        }, FILTER_INPUT_DEBOUNCE_MS);
        return () => window.clearTimeout(timeoutId);
      },
    },
    {
      deps: (s) => [s.compare.databases, s.compare.debouncedFilters, s.compare.show, s.tool],
      run: ({ compare: { databases, debouncedFilters, show } }) => {
        if (state.tool === 'compare' && databases.length) {
          writeLinkSession(buildComparisonLink(databases, debouncedFilters, show));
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
  /** @type {(unknown[] | null)[]} */
  const reactionDeps = reactions.map(() => null);
  /** @type {((() => void) | null)[]} */
  const reactionCleanups = reactions.map(() => null);

  /**
   * Runs the reactions for a committed render: the cleanups of those whose dependencies changed,
   * then their bodies.
   * @param {AppState} snapshot
   */
  function runReactions(snapshot) {
    /** @type {number[]} */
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
      reactionCleanups[index] = /** @type {(() => void) | undefined} */ (reactions[index].run(snapshot)) ?? null;
    }
  }

  /**
   * Questions to the user. One waits at a time; a new one replaces it, and the replaced one never
   * gets an answer. `onAnswer` runs as the question closes, within the same user action, so what it
   * starts renders together with the closing.
   * @template {Question} Q
   * @param {Q} question
   * @param {(answer: Answers[Q['kind']]) => void} onAnswer
   */
  function ask(question, onAnswer) {
    promptCount += 1;
    const prompt = { ...question, id: promptCount };
    pendingPrompt = /** @type {NonNullable<typeof pendingPrompt>} */ ({ prompt, onAnswer });
    setState({ prompt });
  }

  /** @param {Answer} answer */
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

  // Clear asks first, then clears the tool the page shows. For the inspector, it opens the start page
  // afresh, which leaves nothing behind, unless that would lose what Compare holds of its own.
  function clearDatabases() {
    ask({ kind: 'clearDatabases' }, (confirmed) => {
      if (!confirmed) {
        return;
      }

      if (state.tool === 'compare') {
        compare.clear();
      } else if (compare.hasItsOwn()) {
        clearInspector();
      } else {
        openStartPage();
      }
    });
  }

  // The start page without loading it again.
  function clearInspector() {
    endLoads('inspect');
    setState(NOTHING_INSPECTED);
    pushLink(EMPTY_LINK);
    showFromTop();
  }

  // Escape closes the pickers and the chooser over a comparison, and dismisses the question.
  function escape() {
    setState({ catalogModalOpen: false });
    closeChoicePicker();
    compare.closeAdding();
    dismissPrompt();
  }

  // Closing the picker of uploaded files goes back to them, waiting in the Upload card; a list's
  // picker leaves its panel.
  function closeChoicePicker() {
    setState((current) => (current.uploadChoice ? { choicePickerOpen: false, uploadChoice: null } : { choicePickerOpen: false }));
  }

  /**
   * Goes to the other tool, whose link takes the place of the page's in a new history entry. It is as it
   * was left, or starts from its top `afresh`, with a link that names nothing yet, for what it is
   * about to show.
   * @param {Tool} tool
   * @param {{ afresh?: boolean }} [options]
   */
  function showTool(tool, { afresh = false } = {}) {
    if (tool === state.tool) {
      return;
    }

    leaveTool();
    setState({ tool });
    const { detailed } = links[tool];
    pushLink(afresh ? { compare: tool === 'compare' ? 'differences' : null, detailed } : links[tool]);
    if (afresh) {
      showFromTop();
    }
    landArrived();
  }

  // The tool the page shows gives way to the other: its pickers close, and a question goes without an
  // answer, so what it was about does not open.
  function leaveTool() {
    if (state.prompt) {
      endLoads(state.tool);
      if (state.tool === 'inspect' && !state.databases.length) {
        links.inspect = EMPTY_LINK;
      }
    }
    escape();
  }

  // An action shows something new, from the top of the page.
  function showFromTop() {
    setState(({ arrivals }) => ({ arrivals: arrivals + 1 }));
  }

  /**
   * What a tool reads arrives only while the page shows it, since it can change the page's link, which
   * is then its own: `land` waits for that.
   * @param {Tool} tool
   * @param {() => void} land
   */
  function onceShown(tool, land) {
    if (state.tool === tool) {
      land();
    } else {
      arrived[tool].push(land);
    }
  }

  // Lets in what arrived for the tool the page shows now, once whatever brought the page here is done,
  // since it may end the loads that were waiting.
  function landArrived() {
    queueMicrotask(() => {
      for (const land of arrived[state.tool].splice(0)) {
        land();
      }
    });
  }

  /**
   * Settles as `reading` does, when `gate` lets it.
   * @template T
   * @param {(settle: () => void) => void} gate
   * @param {Promise<T>} reading
   * @returns {Promise<T>}
   */
  function settleThrough(gate, reading) {
    return new Promise((resolve, reject) => {
      reading.then(
        (value) => gate(() => resolve(value)),
        (/** @type {unknown} */ error) => gate(() => reject(error)),
      );
    });
  }

  /**
   * @template T
   * @param {Tool} tool
   * @param {Promise<T>} reading
   */
  function whenShown(tool, reading) {
    return settleThrough((settle) => onceShown(tool, settle), reading);
  }

  /**
   * Ends the loads of a tool in progress, when something else decides what it shows from now on: what
   * they wait for never arrives (see unlessEnded). With them go their messages, the question about
   * them, and the FILTER they kept for what they opened.
   * @param {Tool} tool
   */
  function endLoads(tool) {
    lastLoad[tool] += 1;
    pendingPrompt = null;
    setState({ prompt: null });
    showLoading(tool, '');
    if (tool === 'inspect') {
      updateFilterSync({ type: 'preserveFilter', filter: null });
      setState({ addingMessage: '' });
    }
  }

  /**
   * What a tool says while nothing it can show has arrived.
   * @param {Tool} tool
   * @param {string} loadingMessage
   */
  function showLoading(tool, loadingMessage) {
    if (tool === 'inspect') {
      setState({ loadingMessage });
    } else {
      setState(({ compare: held }) => (held.loadingMessage === loadingMessage ? {} : { compare: { ...held, loadingMessage } }));
    }
  }

  /**
   * Starts a load, and returns its ctx, which says which one it is, and of which tool. In place of what
   * the tool shows, it ends those in progress; adding to it ends none, so several databases can be added
   * at once.
   * @param {ActionCtx} actionCtx
   * @param {LoadMode} [mode]
   * @returns {LoadCtx}
   */
  function startLoad(actionCtx, mode = 'replace') {
    if (mode === 'replace') {
      endLoads(actionCtx.tool);
    }

    return { ...actionCtx, load: lastLoad[actionCtx.tool] };
  }

  /**
   * Waits for what a load reads, unless the load ends meanwhile: then it stops here for good, like a
   * question that never gets an answer.
   * @template T
   * @param {LoadCtx} ctx
   * @param {Promise<T>} reading
   */
  function unlessEnded(ctx, reading) {
    return settleThrough((settle) => {
      if (ctx.load === lastLoad[ctx.tool]) {
        settle();
      }
    }, reading);
  }

  /**
   * Waits for what a load reads, unless it ends meanwhile, and until the page shows its tool.
   * @template T
   * @param {LoadCtx} ctx
   * @param {Promise<T>} reading
   */
  function whenRead(ctx, reading) {
    return settleThrough(
      (settle) =>
        onceShown(ctx.tool, () => {
          if (ctx.load === lastLoad[ctx.tool]) {
            settle();
          }
        }),
      reading,
    );
  }

  function clearLoadedSource() {
    setState({
      databases: [],
      iniSource: null,
      uploadChoice: null,
      combinedFilters: NO_COMBINED_FILTERS,
      debouncedCombinedFilters: NO_COMBINED_FILTERS,
    });
  }

  /**
   * A database list, or uploaded files, whose databases are to be chosen. One waits at a time.
   * @param {LoadedList} list
   */
  function showListChoice(list) {
    setState({ uploadChoice: null, iniSource: list });
  }

  /** @param {Choice} nextChoice */
  function showUploadChoice(nextChoice) {
    setState({ iniSource: null, uploadChoice: nextChoice });
  }

  function clearChoice() {
    setState({ iniSource: null, uploadChoice: null });
  }

  /** FILTER as the user sees it: the FILTER of a database, or the shared filter of several. @param {ActionCtx} ctx */
  function currentFilterValue(ctx) {
    if (ctx.databases.length > 1) {
      return ctx.combinedFilters.shared.isSet ? ctx.combinedFilters.shared.value : '';
    }

    return ctx.filterInput;
  }

  /**
   * @param {ActionCtx} ctx
   * @param {boolean} preserveCurrentFilter
   */
  function queueCurrentFilterForPreservedLoad(ctx, preserveCurrentFilter) {
    // Combined databases hand their shared filter over to a database loaded alone.
    const currentFilter = currentFilterValue(ctx);
    updateFilterSync({
      type: 'preserveFilter',
      filter: preserveCurrentFilter && String(currentFilter).trim() ? currentFilter : null,
    });
  }

  /**
   * Loads started by the user: when databases are already loaded, first ask whether to combine them.
   * @param {ActionCtx} ctx
   * @param {(mode: LoadMode) => void} start
   * @param {number} [incomingCount]
   */
  function requestLoad(ctx, start, incomingCount = 1) {
    if (!ctx.databases.length) {
      start('replace');
      return;
    }

    ask({ kind: 'loadMode', incomingCount }, (mode) => {
      if (mode) {
        start(mode);
      }
    });
  }

  /**
   * Asks which databases being combined should replace the loaded ones with their db_id (see
   * findLoadedDbIdConflicts). Resolves to the db_ids to replace, to null when cancelled, or to
   * 'compare': the only one is to be compared with the loaded one instead.
   * @param {LoadedConflict[]} conflicts
   * @returns {Promise<Answers['replaceLoaded']>}
   */
  function askToReplaceLoaded(conflicts) {
    return new Promise((resolve) => ask({ kind: 'replaceLoaded', conflicts }, resolve));
  }

  /**
   * Asks before an entry's own filter replaces a FILTER with terms. Returns whether it asked; the
   * answer then opens the entry with its filter (onAccept) or keeping FILTER (onDecline).
   * @param {ActionCtx} ctx
   * @param {{ nextFilter: string, nextFilterPresent?: boolean, onAccept: () => void, onDecline: () => void }} override
   */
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

  /** @param {CatalogSource} loadedSource */
  function registerSourceInCatalog(loadedSource) {
    setState((current) => ({
      customCatalogOptions: mergeCustomCatalogEntries(
        createCatalogEntriesFromLoadedSource(loadedSource),
        current.customCatalogOptions,
      ),
    }));
  }

  /**
   * @param {ActionCtx} ctx
   * @param {File | undefined} file
   */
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

  /**
   * Files and folders chosen or dropped wait in the Upload card, each added as an item of its own,
   * read one at a time with its progress, until Open opens what they hold (openUploads).
   * @param {UploadSource[]} sources
   */
  function addUploads(sources) {
    if (!sources.length) {
      return;
    }

    const added = sources.map(/** @returns {StagedUpload} */ (source) => {
      uploadCount += 1;
      return { id: uploadCount, kind: source.kind, name: source.name, source, phase: 'waiting', visited: 0, read: 0, total: 0, files: 0, result: null };
    });
    setState((current) => ({ uploads: [...current.uploads, ...added] }));
    void readUploads();
  }

  /**
   * Changes an upload, unless it was removed.
   * @param {number} id
   * @param {Partial<StagedUpload>} changes
   */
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

  /** @param {number} id */
  function removeUpload(id) {
    setState((current) => ({ uploads: current.uploads.filter((upload) => upload.id !== id) }));
  }

  /**
   * Open, under the uploads: a single file opens as a file always has, alone or asking to combine;
   * the only database found in several uploads opens at once; more are offered in the picker of
   * uploaded files, and the uploads wait until a selection from it opens. Lists among them join the
   * catalog for the session.
   * @param {ActionCtx} ctx
   */
  function openUploads(ctx) {
    const { action, offer } = describeStagedUploads(committed.uploads);
    if (action.disabled) {
      return;
    }

    if (action.kind === 'file') {
      const [{ result }] = committed.uploads;
      setState({ uploads: [] });
      openFile(ctx, /** @type {UploadResult} */ (result).records[0].file);
      return;
    }

    for (const list of offer.lists) {
      registerSourceInCatalog(list);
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
      endLoads('inspect');
      setState({ databaseUrl: '' });
      writeLinkDatabase('', { pushHistory: true });
    }
  }

  /**
   * With databases loaded, a new source is read before anything is asked: a list with several
   * entries opens its picker, and anything else asks whether to combine before `open` runs. The only
   * loaded database, read again from its URL, cannot be combined with itself: it opens to be
   * combined, which asks whether to reload it, or to compare it with what it was.
   * @param {ActionCtx} actionCtx
   * @param {string} message
   * @param {() => Promise<LoadedSource>} read
   * @param {(loadedSource: LoadedSource, mode: LoadMode) => unknown} open
   */
  async function readSourceThenAsk(actionCtx, message, read, open) {
    const ctx = startLoad(actionCtx, 'add');
    setState({ addingMessage: message, errorMessage: '' });
    let loadedSource;
    try {
      loadedSource = await whenRead(ctx, read());
    } catch (error) {
      setState({ errorMessage: /** @type {Error} */ (error).message });
      return;
    } finally {
      setState({ addingMessage: '' });
    }

    if (loadedSource.kind !== 'database' && loadedSource.entries.length > 1) {
      registerSourceInCatalog(loadedSource);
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

  /**
   * Adds a database to the loaded ones. When one with its db_id is loaded, the user chooses which
   * of the two stays, or to compare them.
   * @param {Inspection} inspection
   * @param {FilterDefaults} filterDefaults
   */
  async function addDatabase(inspection, filterDefaults) {
    const item = { inspection, filterDefaults };
    const conflicts = findLoadedDbIdConflicts(refs.databases, [item]);
    /** @type {Answers['replaceLoaded']} */
    const replaceDbIds = conflicts.length ? await askToReplaceLoaded(conflicts) : new Set();
    if (replaceDbIds === 'compare') {
      compareConflict(loadedInInspector(), conflicts[0]);
      return;
    }
    if (conflicts.length && !replaceDbIds?.size) {
      return;
    }

    showAddedSession(
      addDatabasesToSession(
        { databases: refs.databases, filters: refs.combinedFilters },
        [item],
        refs.filterInput,
        /** @type {Set<string>} */ (replaceDbIds),
      ),
    );
  }

  /**
   * Shows the loaded databases after some were added or replaced: alone when only one is loaded.
   * @param {Session} session
   */
  function showAddedSession(session) {
    if (session.databases.length > 1) {
      showCombinedSession(session, { pushHistory: true });
      return;
    }

    const filter = String(refs.filterInput).trim() ? refs.filterInput : null;
    showSingleDatabase(session.databases[0], { filter, preserveFilter: true });
  }

  /**
   * Compares a loaded database, which stays, with the one that has its db_id.
   * @param {LoadedInInspector} loaded
   * @param {LoadedConflict} conflict
   */
  function compareConflict(loaded, conflict) {
    compare.compareTwo(loaded, [conflict.loaded, conflict.incoming]);
  }

  /**
   * Shows one database, with `filter` as its FILTER (or its default filter when null).
   * @param {SessionDatabase} database
   * @param {{ filter: string | null, preserveFilter: boolean }} options
   */
  function showSingleDatabase(database, { filter, preserveFilter }) {
    const { source } = database.inspection;
    const sharedUrl = source.sourceKind === 'url' ? source.sourceLabel : '';
    updateFilterSync({ type: 'preserveFilter', filter });
    refs.databases = [database];
    refs.combinedFilters = NO_COMBINED_FILTERS;
    setState({
      databases: [database],
      combinedFilters: NO_COMBINED_FILTERS,
      debouncedCombinedFilters: NO_COMBINED_FILTERS,
      databaseUrl: sharedUrl,
    });
    writeLinkDatabase(sharedUrl, { pushHistory: true, preserveFilter });
  }

  /**
   * Shows several databases together, with their filters, and puts them in the link.
   * @param {Session} session
   * @param {{ pushHistory?: boolean }} [options]
   */
  function showCombinedSession({ databases, filters }, { pushHistory = false } = {}) {
    refs.databases = databases;
    refs.combinedFilters = filters;
    setState({ databases, combinedFilters: filters, debouncedCombinedFilters: filters });
    writeLinkSession(buildCombinedLink(databases, filters), { pushHistory });
  }

  /**
   * Opens the several databases of the page's link (a shared link, or back/forward navigation),
   * combined. Own filters go to the loaded databases with their db_id.
   * @param {LoadCtx} ctx
   * @param {Link} link
   */
  async function loadLinkedSession(ctx, { databases: requested, filter, overrides }) {
    setState({ loadingMessage: `Fetching ${countOf(requested.length, 'database')}...`, errorMessage: '' });
    clearLoadedSource();

    const results = await whenRead(ctx, Promise.allSettled(requested.map((url) => readLinkedDatabase(url))));
    const { loaded, errors } = collectLinkedDatabases(requested, results, { distinct: true });
    setState({ loadingMessage: '', errorMessage: errors.join(' ') });
    for (const loadedSource of loaded) {
      registerSourceInCatalog(loadedSource);
    }

    if (!loaded.length) {
      return;
    }

    const filters = filtersOf({ shared: filter, overrides }, loaded);
    const databases = loaded.map(({ inspection }) => ({ inspection, filterDefaults: NO_FILTER_DEFAULTS }));
    if (databases.length === 1) {
      // Only one of them loaded: show it alone, with the filter it had among the others.
      const [{ inspection }] = databases;
      updateFilterSync({
        type: 'preserveFilter',
        filter: resolveDownloaderFilter(downloaderFilterInputs(filters, inspection)),
      });
      setState({ databases, databaseUrl: inspection.source.sourceLabel });
      writeLinkDatabase(inspection.source.sourceLabel, { preserveFilter: false });
      return;
    }

    showCombinedSession({ databases, filters });
  }

  /**
   * Opens databases chosen together in a picker: alone, replacing the loaded ones, or combined with
   * them. Databases opened alone share the chosen [mister] filter, or else the current FILTER, and
   * keep their list section's filter as their own.
   * @param {ActionCtx} actionCtx
   * @param {ChoiceEntry[]} entries
   * @param {LoadMode} mode
   * @param {{ misterFilter?: string | null }} [options]
   */
  async function loadDatabaseSelection(actionCtx, entries, mode, { misterFilter = null } = {}) {
    const ctx = startLoad(actionCtx, mode);
    const adding = mode !== 'replace';
    const filterValue = currentFilterValue(ctx);
    const currentFilter = String(filterValue).trim() ? filterValue : null;
    const loadedKeys = findLoadedKeys(entries, ctx.databases);
    // Combining leaves out the selected databases that are already loaded.
    const pending = adding ? entries.filter((entry) => !loadedKeys.has(entry.key)) : entries;
    /** @param {string} message */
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

    const fetching = `Fetching ${countOf(pending.length, 'database')}...`;
    showProgress(fetching);
    // Waiting for each one, a load that ends reads no more of them. They are all read even while the
    // page shows Compare, and open once it is back.
    const results = await whenRead(
      ctx,
      settleWithConcurrency(
        pending,
        SELECTION_FETCH_CONCURRENCY,
        (entry) => unlessEnded(ctx, readSelectedEntry(entry)),
        (settled) => showProgress(`${fetching} ${settled} of ${pending.length} done.`),
      ),
    );

    const { loaded, errors } = collectSelectedDatabases(pending, results);
    /** @type {(SessionDatabase & { ownFilter: string | null })[]} */
    const items = [];
    for (const { entry, loadedSource } of loaded) {
      if (entry.dbIdApproximate || loadedSource.inspection.source.sourceKind === 'upload') {
        registerSourceInCatalog(loadedSource);
      }

      items.push({
        inspection: loadedSource.inspection,
        filterDefaults: buildListEntryFilterDefaults(entry, misterFilter),
        ownFilter: entry.sectionFilter ?? null,
      });
    }

    if (!adding) {
      showProgress('');
      const sharedFilter = misterFilter ?? currentFilter;
      const session = startSession(items, sharedFilter !== null ? { isSet: true, value: sharedFilter } : UNSET_FILTER);
      setState({ errorMessage: [...errors, ...session.rejected.map(duplicateMessage)].join(' ') });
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

    await combineWithLoaded(items, errors);
  }

  /** @param {SessionDatabase} database */
  function duplicateMessage({ inspection: { overview, source } }) {
    return `Another selected database has the db_id ${overview.dbId}, so ${source.sourceLabel} was not opened.`;
  }

  /**
   * Combines databases with the loaded ones. Loaded databases with the db_id of a new one stay, unless
   * the user replaces them.
   * @param {SessionDatabase[]} items
   * @param {string[]} [errors]
   */
  async function combineWithLoaded(items, errors = []) {
    const loaded = loadedInInspector();
    const conflicts = findLoadedDbIdConflicts(loaded.databases, items);
    /** @type {Answers['replaceLoaded']} */
    const answer = conflicts.length ? await askToReplaceLoaded(conflicts) : new Set();
    setState({ addingMessage: '' });
    if (answer === null) {
      return;
    }

    const current = refs.databases;
    const session = addDatabasesToSession(
      { databases: current, filters: refs.combinedFilters },
      items,
      refs.filterInput,
      answer === 'compare' ? new Set() : answer,
    );
    // A loaded database the user chose to keep is no error.
    const conflictItems = new Set(conflicts.map(({ incoming }) => incoming));
    setState({
      errorMessage: [...errors, ...session.rejected.filter((item) => !conflictItems.has(item)).map(duplicateMessage)].join(' '),
    });
    if (session.databases.length !== current.length || session.databases.some((database, index) => database !== current[index])) {
      showAddedSession(session);
    }
    if (answer === 'compare') {
      compareConflict(loaded, conflicts[0]);
    }
  }

  // Combine, in Compare: the inspector shows the compared databases together, under their FILTER and
  // the own filters they had, or adds them to the ones it has loaded. Databases with the same db_id
  // cannot be combined.
  function combineCompared() {
    const { databases, filters } = committed.compare;
    if (!databases.length || !haveDistinctDbIds(databases)) {
      return;
    }

    /** @param {LoadMode | null} mode */
    const combine = (mode) => {
      if (mode === 'add') {
        showTool('inspect');
        showFromTop();
        void combineWithLoaded(databases.map((database) => withOwnFilter(database, filters)));
      } else if (mode) {
        showTool('inspect', { afresh: true });
        endLoads('inspect');
        clearLoadedSource();
        setState({ errorMessage: '' });
        showCombinedSession({ databases, filters: filtersOf(filters, databases) });
      }
    };
    if (databasesIncludeLoaded(databases, refs.databases)) {
      combine('replace');
    } else {
      ask({ kind: 'loadMode', incomingCount: databases.length, compared: true }, combine);
    }
  }

  /**
   * Loads a database chosen in a picker: from its uploaded file, or from its URL (`reload` skips the
   * browser's cached copy).
   * @param {Partial<ChoiceEntry>} entry
   * @param {{ reload?: boolean }} [options]
   */
  function readSelectedEntry(entry, { reload = false } = {}) {
    const upload = entry.file ? { file: entry.file, label: entry.origin } : uploadedFiles.get(/** @type {string} */ (entry.dbUrl));
    return upload ? readUploadedFile(upload.file, upload.label) : loadDatabaseSourceUrl(/** @type {string} */ (entry.dbUrl), { reload });
  }

  /**
   * @param {ActionCtx} actionCtx
   * @param {string} url
   * @param {{
   *   registerInCatalog?: boolean,
   *   filterDefaults?: FilterDefaults,
   *   preserveCurrentFilter?: boolean,
   *   mode?: LoadMode,
   * }} [options]
   */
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
   * @param {LoadCtx} ctx
   * @param {LoadedSource} loadedSource
   * @param {{
   *   origin?: 'url' | 'upload',
   *   requestedUrl?: string,
   *   syncLink?: boolean,
   *   visitedUrls?: Set<string>,
   *   registerInCatalog?: boolean,
   *   filterDefaults?: FilterDefaults,
   *   preserveCurrentFilter?: boolean,
   *   mode?: LoadMode,
   * }} [options]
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
      registerSourceInCatalog(loadedSource);
    }

    if (loadedSource.kind === 'database' && adding) {
      void addDatabase(loadedSource.inspection, filterDefaults);
      clearChoice();
      setState({ choicePickerOpen: false, catalogModalOpen: false });
      return;
    }

    if (loadedSource.kind === 'database') {
      setState({ databases: [{ inspection: loadedSource.inspection, filterDefaults }] });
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
      /** @param {boolean} preserveEntryFilter */
      const loadEntry = (preserveEntryFilter) =>
        loadRemoteSource(ctx, entry.dbUrl, {
          syncLink: origin === 'url' ? syncLink : true,
          visitedUrls,
          registerInCatalog: false,
          filterDefaults: buildListEntryFilterDefaults(entry, listMisterFilter(loadedSource)),
          preserveCurrentFilter: preserveEntryFilter,
        });
      /** @param {boolean} preserveSelectedFilter */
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

    setState({ databases: [] });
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

  /**
   * Reads an uploaded file. A database gets an object URL, which names it in the catalog so it can be
   * opened again, and the digest of its content, which recognizes the same file later.
   * @param {File} file
   * @param {string} [label]
   */
  async function readUploadedFile(file, label = file.name) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const loadedSource = await loadDatabaseSourceBytes(bytes, file.name, label);
    if (loadedSource.kind === 'database') {
      loadedSource.inspection.source.sourceUrl = uploadObjectUrl(file, label);
      loadedSource.inspection.source.contentHash = await hashContent(bytes);
    }

    return loadedSource;
  }

  /**
   * @param {File} file
   * @param {string} label
   */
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

  /**
   * Opens one uploaded database file, alone or combined with the loaded databases.
   * @param {ActionCtx} actionCtx
   * @param {{ file: File, origin: string }} upload
   * @param {LoadMode} mode
   * @param {string | null} [misterFilter]
   */
  async function openLocalDatabase(actionCtx, { file, origin }, mode, misterFilter = null) {
    const ctx = startLoad(actionCtx, mode);
    const adding = mode !== 'replace';
    /** @param {string} message */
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
      setState({ errorMessage: /** @type {Error} */ (error).message });
    } finally {
      showProgress('');
    }
  }

  /**
   * @param {ActionCtx} actionCtx
   * @param {File} file
   */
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
      setState({ choicePickerOpen: false, errorMessage: /** @type {Error} */ (error).message });
    } finally {
      setState({ loadingMessage: '' });
    }
  }

  /**
   * Opens an upload that was read while databases were loaded, alone or combined with them.
   * @param {ActionCtx} actionCtx
   * @param {LoadedSource} loadedSource
   * @param {LoadMode} mode
   */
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
      setState({ errorMessage: /** @type {Error} */ (error).message });
    }
  }

  /**
   * Reads a URL and opens what it holds, for a load that has started. A list with one database opens
   * it as part of the same load.
   * @param {LoadCtx} ctx
   * @param {string} input
   * @param {{
   *   syncLink?: boolean,
   *   visitedUrls?: Set<string>,
   *   skipPrepare?: boolean,
   *   registerInCatalog?: boolean,
   *   filterDefaults?: FilterDefaults,
   *   preserveCurrentFilter?: boolean,
   *   mode?: LoadMode,
   * }} [options]
   */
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
      const loadedSource = await whenRead(ctx, loadDatabaseSourceUrl(requestedUrl));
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
      setState({ errorMessage: /** @type {Error} */ (error).message });
    } finally {
      setState(adding ? { addingMessage: '' } : { loadingMessage: '' });
    }
  }

  /**
   * Opens a remote source that was fetched while databases were loaded, alone or combined with them.
   * @param {ActionCtx} actionCtx
   * @param {string} requestedUrl
   * @param {LoadedSource} loadedSource
   * @param {LoadMode} mode
   */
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
      setState({ errorMessage: /** @type {Error} */ (error).message });
    }
  }

  /** The Fetch card: opens the URL in its box. @param {ActionCtx} ctx */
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

  /**
   * Opens one entry of a database list, under the chosen [mister] filter (or none).
   * @param {ActionCtx} ctx
   * @param {ChoiceEntry} entry
   * @param {{ misterFilter?: string | null, mode?: LoadMode }} [options]
   */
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

    /** @param {boolean} preserveCurrentFilter */
    const loadEntry = (preserveCurrentFilter) =>
      startRemoteDatabaseLoad(ctx, /** @type {string} */ (entry.dbUrl), { registerInCatalog: false, filterDefaults, preserveCurrentFilter });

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

  /**
   * Opens databases chosen in a picker. It asks whether to combine only when a loaded database is
   * not part of the selection, since opening the selection alone would close that database.
   * @param {ActionCtx} ctx
   * @param {ChoiceEntry[]} entries
   * @param {(mode: LoadMode) => void} start
   */
  function requestSelectionLoad(ctx, entries, start) {
    if (selectionIncludesLoadedDatabases(entries, ctx.databases)) {
      start('replace');
      return;
    }

    requestLoad(ctx, start, entries.length);
  }

  /**
   * @param {ActionCtx} ctx
   * @param {ChoiceEntry[]} entries
   */
  function openCatalogSelection(ctx, entries) {
    requestSelectionLoad(ctx, entries, (mode) => {
      if (entries.length === 1) {
        const [entry] = entries;
        // An uploaded database is opened again from its file.
        const upload = uploadedFiles.get(/** @type {string} */ (entry.dbUrl));
        if (upload) {
          void openLocalDatabase(ctx, { file: upload.file, origin: upload.label }, mode);
          return;
        }

        startRemoteDatabaseLoad(ctx, /** @type {string} */ (entry.dbUrl), {
          registerInCatalog: Boolean(entry.dbIdApproximate),
          preserveCurrentFilter: true,
          mode,
        });
        return;
      }

      void loadDatabaseSelection(ctx, entries, mode);
    });
  }

  /** Uploads whose databases open leave the Upload card. @param {ChoiceEntry[]} entries */
  function clearOpenedUploads(entries) {
    const offered = new Set(describeStagedUploads(state.uploads).offer.entries.map(({ key }) => key));
    if (entries.some(({ key }) => offered.has(key))) {
      setState({ uploads: [] });
    }
  }

  /**
   * Opens databases chosen from a database list or from uploaded files.
   * @param {ActionCtx} ctx
   * @param {ChoiceEntry[]} entries
   * @param {{ misterFilter: string | null }} options
   */
  function openChoiceSelection(ctx, entries, { misterFilter }) {
    requestSelectionLoad(ctx, entries, (mode) => {
      clearOpenedUploads(entries);
      if (entries.length === 1) {
        const [entry] = entries;
        if (entry.file) {
          void openLocalDatabase(ctx, /** @type {{ file: File, origin: string }} */ (entry), mode, misterFilter);
        } else {
          loadIniEntry(ctx, entry, { misterFilter, mode });
        }
        return;
      }

      void loadDatabaseSelection(ctx, entries, mode, { misterFilter });
    });
  }

  /**
   * "Compare the two", of databases of the catalog, of a list or of files that cannot be selected
   * together: Compare reads them, and what the inspector has loaded stays.
   * @param {ChoiceEntry[]} entries
   * @param {{ misterFilter?: string | null }} [options]
   */
  function compareSelection(entries, { misterFilter = null } = {}) {
    void compare.compareEntries(loadedInInspector(), entries, misterFilter);
  }

  /**
   * Opens a link in the tool it belongs to: the page's own, or the one Back, Forward or the address bar
   * brought, which opens with `openInspected` in the inspector. A link ends the loads in progress, even
   * one that names no database: the page shows what its address says.
   *
   * A link written by hand can name databases of the catalog by their db_id rather than their URL
   * (#db=jtcores). Once the catalog has loaded, each becomes the URL of the first database of the
   * catalog with that db_id, ignoring letter case, in the link too, without a new history entry:
   * the page writes links with URLs only. Then `open` opens the link, unless it changed meanwhile
   * (another link was opened, or the page opened something else). A db_id the catalog does not
   * have stays, and fails to open (missingDbIdMessage).
   * @param {ReturnType<typeof readLink>} link
   * @param {LinkOpener} openInspected
   */
  function openLink(link, openInspected) {
    const ctx = startLoad({ ...INITIAL_CTX, tool: state.tool });
    const open = state.tool === 'compare' ? compare.openLink : openInspected;
    const dbIds = link.databases.filter(isLinkedDbId);
    if (!dbIds.length) {
      open(ctx, link);
      return;
    }

    void openLinkDbIds(ctx, link, dbIds, open);
  }

  /**
   * @param {LoadCtx} ctx
   * @param {Link} link
   * @param {string[]} dbIds
   * @param {LinkOpener} open
   */
  async function openLinkDbIds(ctx, link, dbIds, open) {
    if (ctx.tool === 'compare') {
      setState({ compare: NOTHING_COMPARED });
    }
    showLoading(ctx.tool, `Finding ${dbIds.length === 1 ? dbIds[0] : `${dbIds.length} databases`} in the catalog...`);
    await whenRead(ctx, loadRuntimeCatalog());
    showLoading(ctx.tool, '');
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

  /** A db_id left in a link is one the catalog does not have. @param {string} dbId */
  function missingDbIdMessage(dbId) {
    return state.runtimeCatalog.status === 'error'
      ? `The catalog could not be loaded, so the database with db_id ${dbId} could not be found.`
      : `The catalog has no database with db_id ${dbId}.`;
  }

  /** Reads one of the databases a link combines or compares. @param {string} url */
  async function readLinkedDatabase(url) {
    if (isLinkedDbId(url)) {
      throw new Error(missingDbIdMessage(url));
    }

    return loadDatabaseSourceUrl(url);
  }

  /**
   * Opens the database a link shows alone.
   * @param {LoadCtx} ctx
   * @param {string} url
   */
  function loadLinkedDatabase(ctx, url) {
    if (isLinkedDbId(url)) {
      // As a database that cannot be loaded.
      clearLoadedSource();
      setState({ errorMessage: missingDbIdMessage(url) });
      return;
    }

    void loadRemoteSource(ctx, url, { syncLink: false });
  }

  // Back/forward navigation: opens what the link names, as when the page was first opened. A link of
  // the other tool goes to it, which shows as it was left when the link is the one it had.
  function handlePopState() {
    const link = readLink();
    const tool = link.compare ? 'compare' : 'inspect';
    if (tool === state.tool) {
      links[tool] = link;
      openLink(link, openNavigatedLink);
      return;
    }

    leaveTool();
    const asLeft = isSameLink(link, links[tool]);
    links[tool] = link;
    setState({ tool });
    if (!asLeft) {
      openLink(link, openNavigatedLink);
    }
    landArrived();
  }

  /**
   * @param {LoadCtx} ctx
   * @param {ReturnType<typeof readLink>} link
   */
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
      loadLinkedDatabase(ctx, sharedDatabaseUrl);
      return;
    }

    if (refs.iniSource?.source?.sourceKind === 'url') {
      setState({ iniSource: null });
    }

    if (refs.databases.length > 1 || refs.inspection?.source?.sourceKind === 'url') {
      setState({
        databases: [],
        combinedFilters: NO_COMBINED_FILTERS,
        debouncedCombinedFilters: NO_COMBINED_FILTERS,
      });
    }
  }

  // Opens what a shared link names, once.
  function loadSharedDatabase() {
    const link = readLink();
    if (link.error && state.tool === 'inspect') {
      setState({ errorMessage: link.error });
    }

    openLink(link, openSharedLink);
  }

  /**
   * @param {LoadCtx} ctx
   * @param {Link} link
   */
  function openSharedLink(ctx, link) {
    if (isCombinedLink(link)) {
      void loadLinkedSession(ctx, link);
      return;
    }

    const sharedDatabaseUrl = linkedDatabaseUrl(link);
    if (sharedDatabaseUrl) {
      loadLinkedDatabase(ctx, sharedDatabaseUrl);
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
        setState({ runtimeCatalog: { entries: [], status: 'error', error: /** @type {Error} */ (loadError).message } });
      }
    })();
    return runtimeCatalogLoad;
  }

  // Starts the model on the page, after the reactions of the first render: a shared link opens, and
  // the catalog loads (after the link, so its request starts first, unless the link waits for the
  // catalog to find its db_ids). Returns what stops it: the page's link and back and forward
  // navigation are no longer followed, and uploads' object URLs are released.
  function connect() {
    const unfollowLink = onLinkWritten((link) => {
      links[state.tool] = link;
    });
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
      unfollowLink();
      window.removeEventListener('popstate', handlePopState);
      for (const url of uploadedFiles.keys()) {
        URL.revokeObjectURL(url);
      }
      uploadedFiles.clear();
    };
  }

  /** A database's own filter starts as the filter it gets now. @param {string} dbId */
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

  /** @param {string} dbId */
  function removeOwnFilter(dbId) {
    setState((current) => {
      const { [dbId]: removed, ...overrides } = current.combinedFilters.overrides;
      return { combinedFilters: { ...current.combinedFilters, overrides } };
    });
  }

  return {
    getState,
    subscribe,
    commit,
    runReactions,
    connect,
    answerPrompt,
    escape,
    // The switch: Compare starts with what the inspector has loaded, while it has nothing of its own.
    showInspector: () => showTool('inspect'),
    showCompare: () => compare.arrive(loadedInInspector()),
    clearDatabases,
    /** @param {string} databaseUrl */
    setDatabaseUrl: (databaseUrl) => setState({ databaseUrl }),
    loadUrl: () => loadUrl(makeCtx()),
    /** @param {Drop} drop */
    addDrop: (drop) => addUploads(sourcesFromDrop(drop)),
    /** @param {Iterable<File>} files */
    addChosenFiles: (files) => addUploads(sourcesFromChosenFiles(files)),
    removeUpload,
    clearUploads: () => setState({ uploads: [] }),
    openUploads: () => openUploads(makeCtx()),
    openCatalog: () => setState({ catalogModalOpen: true }),
    closeCatalog: () => setState({ catalogModalOpen: false }),
    /** @param {ChoiceEntry[]} entries */
    openCatalogSelection: (entries) => openCatalogSelection(makeCtx(), entries),
    openChoicePicker: () => setState({ choicePickerOpen: true }),
    closeChoicePicker,
    /**
     * @param {ChoiceEntry[]} entries
     * @param {{ misterFilter: string | null }} options
     */
    openChoiceSelection: (entries, options) => openChoiceSelection(makeCtx(), entries, options),
    compareSelection,
    compareWithLoaded: () => compare.compareWith(loadedInInspector()),
    combineCompared,
    // Compare's own actions.
    compare: {
      toggleEntry: compare.toggleEntry,
      setUrl: compare.setUrl,
      addUrl: compare.addUrl,
      /** @param {Iterable<File>} files */
      addFiles: (files) => compare.addUploads(sourcesFromChosenFiles(files)),
      /** @param {Drop} drop */
      addDrop: (drop) => compare.addUploads(sourcesFromDrop(drop)),
      setSearch: compare.setSearch,
      showCatalog: compare.showCatalog,
      removeItem: compare.removeItem,
      compareChosen: compare.compareChosen,
      openAdding: compare.openAdding,
      closeAdding: compare.closeAdding,
      showOnlyDifferences: compare.showOnlyDifferences,
      swap: compare.swap,
      remove: compare.remove,
      setFilter: compare.setFilter,
      resetFilter: compare.resetFilter,
    },
    /** @param {string} filterInput */
    setFilterInput: (filterInput) => setState({ filterInput }),
    resetFilter: () => setState({ filterInput: selectEffectiveDefaultFilter(committed) }),
    /** @param {string} value */
    setSharedFilter: (value) =>
      setState((current) => ({ combinedFilters: { ...current.combinedFilters, shared: { isSet: true, value } } })),
    resetSharedFilter: () => setState((current) => ({ combinedFilters: { ...current.combinedFilters, shared: UNSET_FILTER } })),
    /**
     * @param {string} dbId
     * @param {string} value
     */
    setOwnFilter: (dbId, value) =>
      setState((current) => ({
        combinedFilters: { ...current.combinedFilters, overrides: { ...current.combinedFilters.overrides, [dbId]: value } },
      })),
    addOwnFilter,
    removeOwnFilter,
  };
}


/** @typedef {ReturnType<typeof createAppModel>} AppModel */
