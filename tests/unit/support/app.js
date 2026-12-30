import { strToU8, zipSync } from 'fflate';

import { createAppModel } from '../../../src/model/appModel.js';
import {
  selectCatalogOptions,
  selectCatalogStatus,
  selectCatalogVersions,
  selectChoice,
  selectEffectiveDefaultFilter,
  selectInspection,
  selectIsCombined,
  selectIsComparing,
} from '../../../src/model/selectors.js';
import {
  buildArchivesIndex,
  buildCollisionsIndex,
  buildCombinedView,
  buildComparison,
  buildDisplayedInspection,
  buildFilesystemIndex,
  buildShownComparison,
  buildTagGroups,
  canResetFilter,
  hasEssentialTag,
  hasUntaggedRows,
  selectTagDictionary,
} from '../../../src/model/views.js';
import { describeAppliedFilter } from '../../../src/lib/combinedFilters.js';
import { findLoadedKeys, findUpdateAllDefaultKeys, selectOnePerDbId } from '../../../src/lib/selection.js';
import { CHANGED_MARK } from '../../../src/lib/compare.js';
import { compareDialogLink, describeComparePlaces, describeCompareStatus, findChosenKeys } from '../../../src/lib/compareDialog.js';
import {
  chosenMisterFilter,
  describePickerActions,
  describePickerEntry,
  filterPickerEntries,
  firstMisterKey,
  pickerToggleAllLabel,
  reducePickerSelection,
  selectedPickerEntries,
  startPickerSelection,
} from '../../../src/lib/pickerSelection.js';
import { findSearchMatches } from '../../../src/lib/search.js';
import { describeStagedUploads } from '../../../src/lib/uploads.js';
import { buildLinkUrl } from '../../../src/lib/urlState.js';
import { FILTER_INPUT_DEBOUNCE_MS, buildCombinedFilterSummaryCopy, buildFilterSummaryCopy } from '../../../src/lib/utils.js';
import { installBrowser } from './browser.js';

const ORIGIN = 'http://localhost';
// How many tasks in a row the app must stay as it is, with nothing in progress, to be settled. One
// is enough for every test today; the others are a margin for work the browser does not track.
const QUIET_ROUNDS = 3;

// A file to upload. Objects become JSON.
export function file(name, content) {
  const bytes = content instanceof Uint8Array ? content : strToU8(typeof content === 'string' ? content : JSON.stringify(content));
  return new File([bytes], name);
}

export function zipJson(value, name = 'db.json') {
  return zipSync({ [name]: strToU8(JSON.stringify(value)) });
}

// Routes (see browser.js) whose answers for some URLs are held back: `answer(url)` lets them arrive, and
// `hold(url)` holds back those of the requests from then on.
export function holdBack(routes, ...urls) {
  const held = new Map();
  const hold = (url) => void held.set(url, Promise.withResolvers());
  urls.forEach(hold);
  return {
    routes: (url) => (held.has(url) ? held.get(url).promise.then(() => routes[url]) : routes[url]),
    hold,
    answer: (url) => held.get(url).resolve(),
  };
}

// The folders and files of a drop, as browsers list them (FileSystemEntry), from { path: content }.
export function droppedEntries(files) {
  const root = { children: new Map() };
  for (const [path, content] of Object.entries(files)) {
    const parts = path.split('/');
    let folder = root;
    parts.slice(0, -1).forEach((part, index) => {
      if (!folder.children.has(part)) {
        folder.children.set(part, { name: part, fullPath: `/${parts.slice(0, index + 1).join('/')}`, children: new Map() });
      }
      folder = folder.children.get(part);
    });
    const name = parts.at(-1);
    folder.children.set(name, { name, fullPath: `/${path}`, content });
  }

  const toEntry = (node) =>
    node.children
      ? {
          isFile: false,
          isDirectory: true,
          name: node.name,
          fullPath: node.fullPath,
          createReader() {
            let read = false;
            return {
              readEntries(resolve) {
                resolve(read ? [] : [...node.children.values()].map(toEntry));
                read = true;
              },
            };
          },
        }
      : { isFile: true, isDirectory: false, name: node.name, fullPath: node.fullPath, file: (resolve) => resolve(file(node.name, node.content)) };
  return [...root.children.values()].map(toEntry);
}

// The app, opened at `path` in a fresh browser, driven the way the page drives it. `maxCompared` lets
// it compare more databases than the page does for now.
export async function openApp(path = '/', { routes = {}, maxCompared } = {}) {
  const browser = installBrowser(new URL(path, ORIGIN).href, { routes });
  const app = startApp(browser, { maxCompared });
  await app.settle();
  return app;
}

// Renders the model as the page does: each change commits a render a moment later (a microtask,
// as a synchronous React update), whose reactions then run, and the model starts after the first
// render. Returns what unmounts it.
function mount(model) {
  let renderScheduled = false;
  const render = () => {
    renderScheduled = false;
    const snapshot = model.getState();
    model.commit(snapshot);
    model.runReactions(snapshot);
  };
  const unsubscribe = model.subscribe(() => {
    if (!renderScheduled) {
      renderScheduled = true;
      queueMicrotask(render);
    }
  });
  render();
  const disconnect = model.connect();
  return () => {
    unsubscribe();
    disconnect();
  };
}

// How a comparison marks a row: with the marks of the databases that have it, when some do not, with
// ≠ when they do not have it alike, or not at all.
function comparisonMark({ comparison }) {
  return comparison ? { same: '', changed: CHANGED_MARK, partial: comparison.group.mark }[comparison.status] : undefined;
}

function startApp(browser, modelOptions) {
  let model = createAppModel(modelOptions);
  let unmount = mount(model);
  let picker = null;
  let closed = false;

  // Runs what is due until the app is quiet: no timer due on the clock, no response, file read or
  // digest in progress, and nothing changed for QUIET_ROUNDS tasks in a row.
  async function settle() {
    let quietRounds = 0;
    for (let round = 0; round < 5000; round += 1) {
      const before = model.getState();
      const ran = browser.clock.runDue();
      const waited = await browser.settled();
      await browser.nextTask();
      if (!ran && !waited && model.getState() === before) {
        quietRounds += 1;
        if (quietRounds >= QUIET_ROUNDS) {
          return;
        }
      } else {
        quietRounds = 0;
      }
    }
    throw new Error('The app kept changing');
  }

  // Answers the question about loaded db_ids with a button of its dialog, which differs for 'one'
  // database and 'several'.
  async function answerReplaceQuestion(about, answerFor) {
    const prompt = model.getState().prompt;
    const count = prompt?.kind === 'replaceLoaded' ? prompt.conflicts.length : 0;
    if (about === 'several' ? count < 2 : count !== 1) {
      throw new Error(`Expected a question about ${about} loaded database(s), got ${prompt?.kind ?? 'none'} about ${count}`);
    }
    // About one database, the question is whether to replace it, or to reload it when the new one
    // is the loaded one again.
    const reload = count === 1 && prompt.conflicts[0].reload;
    if ((about === 'replace one' && reload) || (about === 'reload one' && !reload)) {
      throw new Error(`Expected the question to ${about.split(' ')[0]} the loaded database, got the one to ${reload ? 'reload' : 'replace'} it`);
    }
    model.answerPrompt(answerFor(prompt.conflicts));
    await settle();
  }

  // Lets the debounced FILTERs catch up, as typing pauses do.
  async function pause() {
    await settle();
    browser.clock.advance(FILTER_INPUT_DEBOUNCE_MS);
    await settle();
  }

  // A database picker (the catalog, or a list's or an upload's) as DatabasePickerModal runs it.
  function createPicker(kind) {
    const state = model.getState();
    const choice = kind === 'catalog' ? null : selectChoice(state);
    const entries = kind === 'catalog' ? selectCatalogOptions(state) : choice.entries;
    const preferredKeys = kind === 'catalog' ? findUpdateAllDefaultKeys(entries) : [];
    let selection = startPickerSelection(kind === 'catalog' ? [] : selectOnePerDbId(entries));
    let misterKey = choice ? firstMisterKey(choice) : null;
    // The entries the search shows.
    let shown = entries;
    const dispatch = (action) => {
      selection = reducePickerSelection(selection, action, { entries, preferredKeys });
    };
    const actions = () => describePickerActions(selectedPickerEntries(entries, selection), { maxCompared: model.maxCompared });
    // Closes the picker, then does what its button does after the next paint, as its buttons do.
    const closeAndRun = async (run) => {
      model[kind === 'catalog' ? 'closeCatalog' : 'closeChoicePicker']();
      picker = null;
      await settle();
      run({ misterFilter: choice ? chosenMisterFilter(choice, misterKey) : null });
      await settle();
    };
    const compareEntries = (chosen) =>
      closeAndRun((options) => {
        if (kind === 'catalog') {
          model.openCatalogComparison(chosen);
        } else {
          model.openChoiceComparison(chosen, options);
        }
      });
    const entryNamed = (name) => {
      const entry = entries.find((candidate) => describePickerEntry(candidate) === name);
      if (!entry) {
        throw new Error(`No picker entry named ${name}: ${entries.map(describePickerEntry).join(', ')}`);
      }
      return entry;
    };

    return {
      kind,
      choice,
      entries,
      get names() {
        return entries.map(describePickerEntry);
      },
      get selected() {
        return selectedPickerEntries(entries, selection).map(describePickerEntry);
      },
      get selectedDbIds() {
        return selectedPickerEntries(entries, selection).map((entry) => entry.dbId);
      },
      get loaded() {
        const loadedKeys = findLoadedKeys(entries, model.getState().databases);
        return entries.filter((entry) => loadedKeys.has(entry.key)).map(describePickerEntry);
      },
      get conflict() {
        return selection.conflict;
      },
      get toggleAllLabel() {
        return pickerToggleAllLabel(entries, shown, selection);
      },
      // The label of the button that opens the selection, and whether each button can be pressed.
      get openLabel() {
        return actions().open.label;
      },
      get canOpen() {
        return !actions().open.disabled;
      },
      get canCompare() {
        return !actions().compare.disabled;
      },
      get misterOptions() {
        return choice?.misterOptions ?? [];
      },
      get misterKey() {
        return misterKey;
      },
      // Types the search, and returns the entries it shows.
      search(query) {
        shown = filterPickerEntries(entries, query.trim().toLowerCase());
        return shown.map(describePickerEntry);
      },
      click(name) {
        dispatch({ type: 'toggle', entry: entryNamed(name) });
      },
      check(name) {
        const entry = entryNamed(name);
        if (!selection.selectedKeys.has(entry.key)) {
          dispatch({ type: 'toggle', entry });
        }
      },
      uncheck(name) {
        const entry = entryNamed(name);
        if (selection.selectedKeys.has(entry.key)) {
          dispatch({ type: 'toggle', entry });
        }
      },
      toggleAll() {
        dispatch({ type: 'toggleAll', shown });
      },
      selectUpdateAllDefaults() {
        dispatch({ type: 'preset', keys: preferredKeys });
      },
      replaceConflict() {
        dispatch({ type: 'replaceConflict' });
      },
      cancelConflict() {
        dispatch({ type: 'cancelConflict' });
      },
      setMister(key) {
        misterKey = key;
      },
      async open() {
        if (actions().open.disabled) {
          throw new Error(`"${actions().open.label}" cannot be pressed`);
        }
        const chosen = selectedPickerEntries(entries, selection);
        await closeAndRun((options) => {
          if (kind === 'catalog') {
            model.openCatalogSelection(chosen);
          } else {
            model.openChoiceSelection(chosen, options);
          }
        });
      },
      // Compares the selected databases with each other.
      async compare() {
        if (actions().compare.disabled) {
          throw new Error('Compare cannot be pressed');
        }
        await compareEntries(selectedPickerEntries(entries, selection));
      },
      // Compares the two databases of a db_id conflict, from its question.
      async compareConflict() {
        await compareEntries([selection.conflict.selected, selection.conflict.incoming]);
      },
      async close() {
        if (kind === 'catalog') {
          model.closeCatalog();
        } else {
          model.closeChoicePicker();
        }
        picker = null;
        await settle();
      },
    };
  }

  // The Compare dialog, as CompareModal shows it and calls the model. What it reads is always the
  // dialog as it is now.
  const compareDialog = {
    get dialog() {
      return model.getState().compareDialog;
    },
    // Each place as `mark name`: with the URL or file while the db_id is not known, ending in … while
    // it is read, and only the mark (or `another`) for an empty one.
    get places() {
      return describeComparePlaces(compareDialog.dialog.items, model.maxCompared).map(({ item, group, name, from }) =>
        [group?.mark ?? 'another', item && (name || from), item && !item.database && '…'].filter(Boolean).join(' '),
      );
    },
    // The URL or file of each database in it.
    get sources() {
      return compareDialog.dialog.items.map(({ label }) => label);
    },
    get status() {
      return describeCompareStatus(compareDialog.dialog.items, model.maxCompared).text;
    },
    get canCompare() {
      return describeCompareStatus(compareDialog.dialog.items, model.maxCompared).ready;
    },
    get url() {
      return compareDialog.dialog.url;
    },
    get error() {
      return compareDialog.dialog.error;
    },
    // The list or files whose databases it offers instead of the catalog's.
    get source() {
      return compareDialog.dialog.source?.label ?? null;
    },
    get entries() {
      return compareDialog.dialog.source?.entries ?? selectCatalogVersions(model.getState());
    },
    get names() {
      return compareDialog.entries.map(describePickerEntry);
    },
    // The checked ones.
    get chosen() {
      const chosenKeys = findChosenKeys(compareDialog.entries, compareDialog.dialog.items);
      return compareDialog.entries.filter((entry) => chosenKeys.has(entry.key)).map(describePickerEntry);
    },
    // The link its button copies, after the #.
    get link() {
      return new URL(buildLinkUrl(compareDialogLink(compareDialog.dialog.items))).hash;
    },
    async click(text) {
      const entry = compareDialog.entries.find((candidate) => describePickerEntry(candidate).includes(text));
      if (!entry) {
        throw new Error(`The dialog lists no ${text}: ${compareDialog.names.join(', ')}`);
      }
      model.toggleCompareEntry(entry);
      await settle();
    },
    async addUrl(url) {
      model.setCompareUrl(url);
      model.addCompareUrl();
      await settle();
    },
    async addFiles(...files) {
      model.addCompareFiles(files);
      await settle();
    },
    async drop(entries) {
      model.addCompareDrop({ entries, files: [] });
      await settle();
    },
    async remove(position) {
      model.removeCompareItem(compareDialog.dialog.items[position].id);
      await settle();
    },
    async compare() {
      if (!compareDialog.canCompare) {
        throw new Error(`Compare cannot be pressed: ${compareDialog.status}`);
      }
      model.compareChosen();
      await settle();
    },
  };

  const app = {
    browser,
    get model() {
      return model;
    },
    get state() {
      return model.getState();
    },
    settle,
    pause,
    // The page's link, after the #, as written.
    get hash() {
      return browser.window.location.hash;
    },
    get url() {
      return browser.window.location.href;
    },
    get historyLength() {
      return browser.window.history.length;
    },
    // The pages loaded afresh, by their address.
    get pageLoads() {
      return browser.window.pageLoads;
    },
    get prompt() {
      return model.getState().prompt;
    },
    get errorMessage() {
      return model.getState().errorMessage;
    },
    get filter() {
      return model.getState().filterInput;
    },
    get databaseUrl() {
      return model.getState().databaseUrl;
    },
    get catalog() {
      const state = model.getState();
      return { options: selectCatalogOptions(state), status: selectCatalogStatus(state) };
    },
    get canResetFilter() {
      const state = model.getState();
      return canResetFilter(state.filterInput, selectEffectiveDefaultFilter(state));
    },
    // What the page shows below the loaders.
    get view() {
      const state = model.getState();
      const inspection = selectInspection(state);
      const displayed = buildDisplayedInspection(inspection, state.debouncedFilterInput);
      const combined = selectIsCombined(state) ? buildCombinedView(state.databases, state.debouncedCombinedFilters) : null;
      const comparison = selectIsComparing(state)
        ? buildShownComparison(buildComparison(state.databases, state.debouncedCombinedFilters), state.compare)
        : null;
      const active = comparison ?? combined ?? displayed;
      // A row's heading, and the database chip next to it in combined views, or its mark in a
      // comparison.
      const rows = (index) =>
        index
          ? [...index.rowsById.values()].map((row) => {
              const entry = row.type === 'archive' ? row.archive : row.node;
              const name = row.type === 'archive' ? entry.title : entry.name;
              return comparison ? { name, mark: comparisonMark(entry) } : { name, dbId: entry.dbId ?? null };
            })
          : [];
      const marked = (index) => rows(index).map(({ name, mark }) => `${mark} ${name}`.trim());
      const filesystemIndex = buildFilesystemIndex(active);
      const archivesIndex = buildArchivesIndex(active);
      const collisionsIndex = buildCollisionsIndex(combined);
      const tagGroups = buildTagGroups(comparison?.sides ?? combined?.databases ?? null, selectTagDictionary(displayed));
      return {
        inspection: displayed,
        combined,
        comparison,
        // The rows of a comparison, each with its mark before its name.
        compared: comparison ? { files: marked(filesystemIndex), archives: marked(archivesIndex) } : null,
        heading: comparison
          ? `${state.databases.length} compared databases`
          : combined
            ? `${state.databases.length} combined databases`
            : inspection?.overview.dbId ?? null,
        cards: comparison
          ? comparison.sides.map(({ mark, name }) => `${mark} ${name}`)
          : combined
            ? state.databases.map(({ inspection: database }) => database.overview.dbId)
            : [],
        files: rows(filesystemIndex).map(({ name }) => name),
        archives: rows(archivesIndex).map(({ name }) => name),
        collisions: rows(collisionsIndex).map(({ name }) => name),
        fileRows: rows(filesystemIndex),
        archiveRows: rows(archivesIndex),
        collisionRows: rows(collisionsIndex),
        filesystemIndex,
        archivesIndex,
        collisionsIndex,
        tagGroups,
        hasEssentialHint: hasEssentialTag(tagGroups),
        hasUntaggedItems: hasUntaggedRows(filesystemIndex),
        summary: combined ? buildCombinedFilterSummaryCopy(combined) : displayed ? buildFilterSummaryCopy(displayed.activeFilter) : null,
        issues: active?.issues.map((issue) => issue.message) ?? [],
        appliedFilters: combined?.databases.map((database) => {
          const applied = describeAppliedFilter(database);
          return `${database.dbId}${applied.filter}${applied.source}`;
        }),
        choice: selectChoice(state),
      };
    },
    get picker() {
      return picker;
    },
    // null while it is closed.
    get compareDialog() {
      return model.getState().compareDialog ? compareDialog : null;
    },
    // The FILTER boxes of combined databases: the shared one, and each database's own.
    get sharedFilter() {
      return model.getState().combinedFilters.shared.value;
    },
    ownFilter(dbId) {
      return model.getState().combinedFilters.overrides[dbId];
    },
    // The find bar's matches for a query, in the order Enter goes through them.
    find(query) {
      const { filesystemIndex, archivesIndex, collisionsIndex, hasEssentialHint } = app.view;
      return findSearchMatches({ query, filesystemIndex, archivesIndex, collisionsIndex, hasEssentialHint });
    },

    // Chosen files: one opens as it is; several offer their databases to choose from.
    // Chooses files, waits as they are read, then presses Open: one opens as before, several
    // offer their databases in the picker.
    async upload(...files) {
      await app.addFiles(...files);
      await app.openUploads();
    },
    // Drops files and folders (see droppedEntries), waits as they are read, then presses Open.
    async drop(entries) {
      await app.addDrop(entries);
      await app.openUploads();
    },
    // The Upload card's list: chosen files and dropped files and folders wait in it until Open.
    async addFiles(...files) {
      model.addChosenFiles(files);
      await settle();
    },
    async addDrop(entries) {
      model.addDrop({ entries, files: [] });
      await settle();
    },
    async openUploads() {
      model.openUploads();
      await settle();
    },
    async removeUpload(name) {
      const upload = model.getState().uploads.find((candidate) => candidate.name === name);
      if (!upload) {
        throw new Error(`No upload named ${name}`);
      }
      model.removeUpload(upload.id);
      await settle();
    },
    async clearUploads() {
      model.clearUploads();
      await settle();
    },
    // What the Upload card shows of its list: each row as `name · size · status`, and its Open button.
    get uploads() {
      const { rows, action, compare } = describeStagedUploads(model.getState().uploads, { maxCompared: model.maxCompared });
      return {
        rows: rows.map(({ name, size, status }) => [name, size, status].filter(Boolean).join(' · ')),
        open: action.disabled ? `${action.label} (disabled)` : action.label,
        ...(compare ? { compare: compare.label } : {}),
      };
    },
    // Types the URL, then presses Fetch.
    async fetch(url) {
      model.setDatabaseUrl(url);
      await settle();
      model.loadUrl();
      await settle();
    },
    // Types in FILTER, then waits as long as a typing pause; `{ pause: false }` goes on at once,
    // before the debounced FILTER catches up.
    async typeFilter(value, { pause: waits = true } = {}) {
      model.setFilterInput(value);
      await (waits ? pause() : settle());
    },
    async clearFilter() {
      model.resetFilter();
      await pause();
    },
    async typeSharedFilter(value, { pause: waits = true } = {}) {
      model.setSharedFilter(value);
      await (waits ? pause() : settle());
    },
    async giveOwnFilter(dbId) {
      model.addOwnFilter(dbId);
      await pause();
    },
    // The Clear of the shared FILTER box, and the Remove of a database's own filter.
    async clearSharedFilter() {
      model.resetSharedFilter();
      await pause();
    },
    async removeOwnFilter(dbId) {
      model.removeOwnFilter(dbId);
      await pause();
    },
    async typeOwnFilter(dbId, value) {
      model.setOwnFilter(dbId, value);
      await pause();
    },
    // Answers the question on screen, checking it is the expected one.
    async answer(kind, value) {
      const prompt = model.getState().prompt;
      if (prompt?.kind !== kind) {
        throw new Error(`Expected a ${kind} question, got ${prompt?.kind ?? 'none'}`);
      }
      model.answerPrompt(value);
      await settle();
    },
    loadAlone() {
      return app.answer('loadMode', 'replace');
    },
    combine() {
      return app.answer('loadMode', 'add');
    },
    // Compare, in the same question: it compares the new databases with the loaded ones.
    compare() {
      if (!model.getState().prompt?.canCompare) {
        throw new Error('The question does not offer to compare');
      }
      return app.answer('loadMode', 'compare');
    },
    cancelLoad() {
      return app.answer('loadMode', null);
    },
    // Presses a button of the page: one of the model's actions, by its name.
    async press(action, ...args) {
      model[action](...args);
      await settle();
    },
    // The answers of the question about loaded db_ids (ReplaceLoadedModal). About one database it
    // offers "Keep the loaded one" and "Replace it", or "Reload it" when the new database is the
    // loaded one again; about several, a checkbox each (all checked at first), Cancel and Continue.
    keepLoaded() {
      return answerReplaceQuestion('one', () => new Set());
    },
    replaceIt() {
      return answerReplaceQuestion('replace one', ([{ dbId }]) => new Set([dbId]));
    },
    reloadIt() {
      return answerReplaceQuestion('reload one', ([{ dbId }]) => new Set([dbId]));
    },
    continueReplacing(...checkedDbIds) {
      return answerReplaceQuestion('several', () => new Set(checkedDbIds));
    },
    cancelReplace() {
      return answerReplaceQuestion('several', () => null);
    },
    async escape() {
      model.escape();
      await settle();
    },
    // The Clear button of the loaded databases, which asks first.
    async clearDatabases() {
      model.clearDatabases();
      await settle();
    },
    openCatalog() {
      model.openCatalog();
      picker = createPicker('catalog');
      return picker;
    },
    // The list or upload picker that is open.
    openChoice() {
      if (!model.getState().choicePickerOpen) {
        model.openChoicePicker();
      }
      picker = createPicker('choice');
      return picker;
    },
    // Types a link to another # of this page in the address bar.
    async openLink(hash) {
      browser.window.navigate(hash);
      await settle();
    },
    async back() {
      browser.window.history.back();
      await settle();
    },
    async forward() {
      browser.window.history.forward();
      await settle();
    },
    // A new page at the same address, as a reload.
    async reload() {
      unmount();
      model = createAppModel(modelOptions);
      unmount = mount(model);
      picker = null;
      await settle();
    },
    close() {
      if (!closed) {
        closed = true;
        unmount();
        browser.restore();
      }
    },
  };
  return app;
}
