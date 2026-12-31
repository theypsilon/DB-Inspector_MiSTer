import { listCatalogVersions, mergeCatalogEntries } from '../lib/catalog.js';
import { buildIniListFilterDefaults, NO_FILTER_DEFAULTS, resolveEffectiveDefaultFilter } from '../lib/filterDefaults.js';
import { buildListChoice } from '../lib/selection.js';

/** @import { CatalogEntry, LoadedList } from '../lib/database.js' */
/** @import { SessionDatabase } from '../lib/combinedFilters.js' */
/** @import { Choice } from '../lib/selection.js' */
/** @import { AppState } from './appModel.js' */

// Values derived from the app model's state, shared by the React view and the reactions of the
// model. Values whose identity matters (a list's choice, the catalog) are cached per input.

/** The only database the inspector has loaded. @param {AppState} state */
export function selectInspection(state) {
  return state.databases.length === 1 ? state.databases[0].inspection : null;
}

/** The inspector shows several databases combined. @param {AppState} state */
export function selectIsCombined(state) {
  return state.databases.length > 1;
}

/** @param {SessionDatabase[]} databases */
function nameSources(databases) {
  return databases
    .map(({ inspection: { source, overview } }) => `${source.sourceLabel}:${overview.dbId}:${overview.timestamp}`)
    .join('|');
}

/**
 * Names what the inspector has loaded: a new value means a new source, which resets FILTER.
 * @param {Pick<AppState, 'databases'>} state
 */
export function selectInspectionKeyBase({ databases }) {
  return databases.length ? nameSources(databases) : 'empty';
}

/** Names what Compare compares, or '' while its databases are being chosen. @param {Pick<AppState, 'compare'>} state */
export function selectComparisonKeyBase({ compare: { databases } }) {
  return databases.length ? `compared:${nameSources(databases)}` : '';
}

/** @type {WeakMap<LoadedList, Choice>} */
const listChoices = new WeakMap();

/** @param {AppState} state */
export function selectListChoice(state) {
  const { iniSource } = state;
  if (!iniSource) {
    return null;
  }

  if (!listChoices.has(iniSource)) {
    listChoices.set(iniSource, buildListChoice(iniSource));
  }
  return /** @type {Choice} */ (listChoices.get(iniSource));
}

/** A database list, or uploaded files, whose databases are being chosen. @param {AppState} state */
export function selectChoice(state) {
  return state.uploadChoice ?? selectListChoice(state);
}

/**
 * Default filters contributed by the loaded source: the database's INI entry, or a database list's
 * [mister] section while one of its entries is being chosen.
 * @param {AppState} state
 */
export function selectSourceFilterDefaults(state) {
  if (state.databases.length) {
    return state.databases[0].filterDefaults;
  }

  return state.iniSource ? buildIniListFilterDefaults(state.iniSource) : NO_FILTER_DEFAULTS;
}

/** @param {AppState} state */
export function selectEffectiveDefaultFilter(state) {
  return resolveEffectiveDefaultFilter({
    ...selectSourceFilterDefaults(state),
    databaseDefaultFilter: selectInspection(state)?.overview.defaultFilter || '',
  });
}

/**
 * Selects what `merge` makes of the session's entries and the runtime catalog, again only when they
 * change.
 * @param {(custom: CatalogEntry[], runtime: CatalogEntry[]) => CatalogEntry[]} merge
 * @returns {(state: AppState) => CatalogEntry[]}
 */
function selectMergedCatalog(merge) {
  /** @type {{ custom: CatalogEntry[], runtime: CatalogEntry[] } | null} */
  let inputs = null;
  /** @type {CatalogEntry[]} */
  let options = [];
  return ({ customCatalogOptions, runtimeCatalog }) => {
    if (inputs?.custom !== customCatalogOptions || inputs?.runtime !== runtimeCatalog.entries) {
      inputs = { custom: customCatalogOptions, runtime: runtimeCatalog.entries };
      options = merge(customCatalogOptions, runtimeCatalog.entries);
    }
    return options;
  };
}

// The catalog: session entries merged over the runtime catalog.
export const selectCatalogOptions = selectMergedCatalog(mergeCatalogEntries);
// The catalog as Compare lists it, with the versions of a database opened from other URLs.
export const selectCatalogVersions = selectMergedCatalog(listCatalogVersions);

/** @param {AppState} state */
export function selectCatalogStatus(state) {
  return selectCatalogOptions(state).length > 0 ? 'ready' : state.runtimeCatalog.status;
}
