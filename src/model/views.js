import { applyInspectionFilter, summarizeInspectionStorage } from '../lib/database.js';
import { buildCollisionTree, combineDatabaseViews, countCombinedFiles } from '../lib/combine.js';
import { UNSET_FILTER, downloaderFilterInputs } from '../lib/combinedFilters.js';
import { compareDatabaseViews, onlyDifferences, onlyModified, onlySame } from '../lib/compare.js';
import { normalizeFilterPromptValue, resolveDownloaderFilter, resolveDownloaderFilterSource } from '../lib/filterDefaults.js';
import { buildFlatArchiveIndex, buildFlatNodeIndex } from '../lib/treeIndex.js';
import { selectComparisonKeyBase, selectInspectionKeyBase, selectIsCombined } from './selectors.js';

/** @import { CombinedView } from '../lib/combine.js' */
/** @import { CombinedFilters, SessionDatabase } from '../lib/combinedFilters.js' */
/** @import { CompareMode, Comparison, ShownArchive, ShownNode } from '../lib/compare.js' */
/** @import { DatabaseOverview, FilteredInspection, Inspection } from '../lib/database.js' */
/** @import { RowIndex } from '../lib/treeIndex.js' */
/** @import { AppState } from './appModel.js' */

// What the page shows for the app model's state: the filtered views, their row indexes, and the
// values the panels derive from them. The view memoizes these; tests call them directly.

/** @typedef {DatabaseOverview['tagDictionary']} TagDictionary */
/** The tags of a database, which has no db_id here when it is alone. @typedef {{ dbId: string | null, tags: TagDictionary }} TagGroup */
/**
 * What the page shows in its lists: a database, or several combined or compared.
 * @typedef {{ filesystemTree: { children: ShownNode[] }, archiveViews: ShownArchive[], withoutRuns?: boolean }} ShownView
 */

/** @type {TagDictionary} */
const EMPTY_TAGS = [];

/**
 * @param {Inspection | null} inspection
 * @param {string} filter
 */
export function buildDisplayedInspection(inspection, filter) {
  return inspection ? applyInspectionFilter(inspection, filter) : null;
}

/**
 * Combined databases: each one filtered as Downloader would filter it, then put together.
 * @param {SessionDatabase[]} databases
 * @param {CombinedFilters} filters
 */
export function buildCombinedView(databases, filters) {
  if (databases.length < 2) {
    return null;
  }

  return combineDatabaseViews(
    databases.map(({ inspection }) => {
      const filterInputs = downloaderFilterInputs(filters, inspection);
      const effectiveFilter = resolveDownloaderFilter(filterInputs);
      return {
        dbId: inspection.overview.dbId,
        view: applyInspectionFilter(inspection, effectiveFilter),
        effectiveFilter,
        filterSource: resolveDownloaderFilterSource(filterInputs),
      };
    }),
  );
}

/**
 * Compared databases: each one filtered with the same FILTER, then merged into one view that says
 * what differs between them.
 * @param {SessionDatabase[]} databases
 * @param {Pick<CombinedFilters, 'shared'>} filters
 */
export function buildComparison(databases, { shared }) {
  if (databases.length < 2) {
    return null;
  }

  const filter = shared.isSet ? shared.value : '';
  return compareDatabaseViews(
    databases.map(({ inspection }) => ({ dbId: inspection.overview.dbId, view: applyInspectionFilter(inspection, filter) })),
  );
}

/** What each CompareMode but `all` keeps of a comparison. @type {Record<Exclude<CompareMode, 'all'>, (comparison: Comparison) => Comparison>} */
const ONLY = {
  differences: onlyDifferences,
  modified: (comparison) => onlyModified(comparison),
  'modified-files': (comparison) => onlyModified(comparison, 'file'),
  'modified-folders': (comparison) => onlyModified(comparison, 'folder'),
  same: onlySame,
};

/**
 * What the page shows of a comparison: some of it, or everything (see CompareMode).
 * @param {Comparison | null} comparison
 * @param {AppState['compare']['show']} show
 */
export function buildShownComparison(comparison, show) {
  return comparison && show !== 'all' ? ONLY[show](comparison) : comparison;
}

/**
 * How many files databases list before any filter, counted as their views count them: archive
 * entries included, and once a path several combined databases install, or a file several compared
 * ones have.
 * @param {SessionDatabase[]} databases
 * @param {{ comparing?: boolean }} [options]
 */
export function countLoadedFiles(databases, { comparing = false } = {}) {
  if (comparing) {
    return buildComparison(databases, { shared: UNSET_FILTER })?.summary.files.total ?? 0;
  }
  if (databases.length > 1) {
    // An inspection before its filter holds every record its filtered views start from.
    return countCombinedFiles(databases.map(({ inspection }) => ({ dbId: inspection.overview.dbId, view: inspection })));
  }
  return databases.length ? applyInspectionFilter(databases[0].inspection, '').activeFilter.resultCounts.files : 0;
}

/** @param {ShownView | null} activeView */
export function buildFilesystemIndex(activeView) {
  return activeView ? buildFlatNodeIndex(activeView.filesystemTree.children, { withoutRuns: activeView.withoutRuns }) : null;
}

/** @param {ShownView | null} activeView */
export function buildArchivesIndex(activeView) {
  return activeView?.archiveViews.length ? buildFlatArchiveIndex(activeView.archiveViews, { withoutRuns: activeView.withoutRuns }) : null;
}

/** @param {CombinedView | null} combinedView */
export function buildCollisionsIndex(combinedView) {
  return combinedView?.collisions.length ? buildFlatNodeIndex(buildCollisionTree(combinedView.collisions).children) : null;
}

/**
 * @param {{
 *   combinedView: CombinedView | null,
 *   displayedInspection: FilteredInspection | null,
 *   clusterSizeBytes: number,
 * }} shown
 */
export function buildStorageSummary({ combinedView, displayedInspection, clusterSizeBytes }) {
  if (combinedView) {
    return summarizeInspectionStorage(combinedView.storageView, clusterSizeBytes);
  }

  return displayedInspection ? summarizeInspectionStorage(displayedInspection, clusterSizeBytes) : null;
}

/** @param {Inspection | null} displayedInspection */
export function selectTagDictionary(displayedInspection) {
  return displayedInspection?.overview.tagDictionary ?? EMPTY_TAGS;
}

/**
 * The tag dictionaries shown: one per combined or compared database ([{ dbId, view }], or null), or a
 * single one with a null dbId.
 * @param {{ dbId: string, view: Inspection }[] | null} databases
 * @param {TagDictionary | null} tagDictionary That of a database alone; not needed with several.
 * @returns {TagGroup[]}
 */
export function buildTagGroups(databases, tagDictionary) {
  if (databases) {
    return databases.map(({ dbId, view }) => ({ dbId, tags: view.overview.tagDictionary }));
  }

  return [{ dbId: null, tags: /** @type {TagDictionary} */ (tagDictionary) }];
}

/** @param {TagGroup[]} tagGroups */
export function hasEssentialTag(tagGroups) {
  return tagGroups.some(({ tags }) => tags.some((tag) => tag.name === 'essential'));
}

/** @param {RowIndex | null} filesystemIndex */
export function hasUntaggedRows(filesystemIndex) {
  if (!filesystemIndex) {
    return false;
  }

  for (const [, row] of filesystemIndex.rowsById) {
    const tags = row.node?.primaryFields?.find((field) => field.kind === 'tags');
    if (!tags || !Array.isArray(tags.value) || tags.value.length === 0) {
      return true;
    }
  }
  return false;
}

/** Names what the tree sections show of the inspector: a new key gives them fresh rows. @param {AppState} state */
export function selectInspectionKey(state) {
  const base = selectInspectionKeyBase(state);
  return selectIsCombined(state)
    ? `${base}:${JSON.stringify(state.debouncedCombinedFilters)}`
    : `${base}:${String(state.debouncedFilterInput).trim().toLowerCase()}`;
}

/** Names what the tree sections show of a comparison. @param {AppState} state */
export function selectComparisonKey(state) {
  const { show, debouncedFilters } = state.compare;
  return `${selectComparisonKeyBase(state)}:${show}:${JSON.stringify(debouncedFilters.shared)}`;
}

/**
 * Whether Clear would change FILTER: it returns FILTER to the effective default.
 * @param {string} filterInput
 * @param {string} effectiveDefaultFilter
 */
export function canResetFilter(filterInput, effectiveDefaultFilter) {
  return normalizeFilterPromptValue(filterInput) !== normalizeFilterPromptValue(effectiveDefaultFilter);
}
