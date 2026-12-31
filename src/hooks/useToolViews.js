import { useMemo } from 'react';
import {
  selectComparisonKeyBase,
  selectInspection,
  selectInspectionKeyBase,
  selectIsCombined,
} from '../model/selectors.js';
import {
  buildArchivesIndex,
  buildCollisionsIndex,
  buildCombinedView,
  buildComparison,
  buildDisplayedInspection,
  buildFilesystemIndex,
  buildShownComparison,
  buildStorageSummary,
  buildTagGroups,
  hasEssentialTag,
  hasUntaggedRows,
  selectComparisonKey,
  selectInspectionKey,
  selectTagDictionary,
} from '../model/views.js';

/** @import { AppState } from '../model/appModel.js' */
/** @import { ShownView, TagGroup } from '../model/views.js' */

// What the page shows of each tool (see views.js). Each part is built again only when what it comes
// from changes, so going to the other tool and back builds nothing, and the trees get the same
// indexes, by which their rows come back as they were left (see useTreeRowState).

/**
 * What the page's sections take from what a tool shows (`activeView`, null when it shows nothing):
 * the rows of its trees, and whether FILTER has the hints of some databases.
 * @template {ShownView} V
 * @param {V | null} activeView
 * @param {TagGroup[]} tagGroups
 */
function useSections(activeView, tagGroups) {
  const filesystemIndex = useMemo(() => buildFilesystemIndex(activeView), [activeView]);
  const archivesIndex = useMemo(() => buildArchivesIndex(activeView), [activeView]);
  const hasUntaggedItems = useMemo(() => hasUntaggedRows(filesystemIndex), [filesystemIndex]);
  const hasEssentialHint = useMemo(() => hasEssentialTag(tagGroups), [tagGroups]);
  return { activeView, filesystemIndex, archivesIndex, hasUntaggedItems, hasEssentialHint };
}

/**
 * The inspector: the only database it has loaded, or several combined.
 * @param {AppState} state
 * @param {number} clusterSizeBytes
 */
export function useInspectorView(state, clusterSizeBytes) {
  const { databases, debouncedFilterInput, debouncedCombinedFilters } = state;
  const inspection = selectInspection(state);
  const isCombined = selectIsCombined(state);
  const displayedInspection = useMemo(
    () => buildDisplayedInspection(inspection, debouncedFilterInput),
    [inspection, debouncedFilterInput],
  );
  const combinedView = useMemo(
    () => (isCombined ? buildCombinedView(databases, debouncedCombinedFilters) : null),
    [isCombined, databases, debouncedCombinedFilters],
  );
  const collisionsIndex = useMemo(() => buildCollisionsIndex(combinedView), [combinedView]);
  const storageSummary = useMemo(
    () => buildStorageSummary({ combinedView, displayedInspection, clusterSizeBytes }),
    [clusterSizeBytes, combinedView, displayedInspection],
  );
  const tagGroups = useMemo(
    () => buildTagGroups(combinedView?.databases ?? null, selectTagDictionary(displayedInspection)),
    [combinedView, displayedInspection],
  );
  const sections = useSections(combinedView ?? displayedInspection, tagGroups);
  return {
    ...sections,
    collisionsIndex,
    inspection,
    isCombined,
    displayedInspection,
    combinedView,
    storageSummary,
    isFiltering: combinedView?.isFiltering ?? Boolean(displayedInspection?.activeFilter.isFiltering),
    keyBase: selectInspectionKeyBase(state),
    key: selectInspectionKey(state),
  };
}

/**
 * Compare: what differs between its databases (`comparison`), and what of it the page shows.
 * @param {AppState} state
 */
export function useComparisonView(state) {
  const { databases, show, debouncedFilters } = state.compare;
  const comparison = useMemo(() => buildComparison(databases, debouncedFilters), [databases, debouncedFilters]);
  const shownComparison = useMemo(() => buildShownComparison(comparison, show), [comparison, show]);
  const tagGroups = useMemo(() => buildTagGroups(comparison?.sides ?? [], null), [comparison]);
  const sections = useSections(shownComparison, tagGroups);
  return {
    ...sections,
    collisionsIndex: null,
    comparison,
    isFiltering: Boolean(comparison?.isFiltering),
    keyBase: selectComparisonKeyBase(state),
    key: selectComparisonKey(state),
  };
}
