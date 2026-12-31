// Keeps the FILTER box and the `filter` of the page's link in step with the loaded source.
//
// - When a new source (or a new default filter) arrives, FILTER is reset to a filter preserved
//   from before the load, else the link's `filter`, else the effective default.
// - Link writes wait until the debounced FILTER has caught up with that reset value, so a stale
//   filter from the previous source is never shared for the new one.
//
// The app keeps this state in a ref rather than React state: effects running in the same commit
// must see each other's updates immediately.

/**
 * @typedef {object} FilterSync
 * @property {string | null} preservedFilter
 * @property {string} expectedFilter
 * @property {boolean} urlWritesEnabled
 */

/**
 * @typedef {{ type: 'preserveFilter', filter: string | null }
 *   | { type: 'sourceChanged', hasInspection: boolean, sharedFilter: { isPresent: boolean, value: string }, effectiveDefaultFilter: string }
 *   | { type: 'filterSettled', hasInspection: boolean, debouncedFilter: string }} FilterSyncEvent
 */

/** @type {Readonly<FilterSync>} */
export const INITIAL_FILTER_SYNC = Object.freeze({
  // FILTER to keep for the next loaded source, or null to let that source decide.
  preservedFilter: null,
  // Value the debounced FILTER must reach before URL writes resume.
  expectedFilter: '',
  urlWritesEnabled: false,
});

/**
 * Returns the next state and, for `sourceChanged`, the value FILTER must be reset to (or null).
 * @param {FilterSync} state
 * @param {FilterSyncEvent} event
 * @returns {{ state: FilterSync, filterToApply: string | null }}
 */
export function reduceFilterSync(state, event) {
  switch (event.type) {
    case 'preserveFilter':
      return { state: { ...state, preservedFilter: event.filter }, filterToApply: null };

    case 'sourceChanged': {
      const { hasInspection, sharedFilter, effectiveDefaultFilter } = event;
      const { preservedFilter } = state;
      if (preservedFilter === null && !sharedFilter.isPresent && !hasInspection) {
        return { state: { ...state, expectedFilter: '', urlWritesEnabled: false }, filterToApply: null };
      }

      // Still loading: keep the preserved filter for the source that is about to arrive.
      if (preservedFilter !== null && !hasInspection) {
        return { state: { ...state, urlWritesEnabled: false }, filterToApply: null };
      }

      const filter =
        preservedFilter !== null
          ? preservedFilter
          : sharedFilter.isPresent
            ? sharedFilter.value
            : effectiveDefaultFilter;
      return {
        state: { preservedFilter: null, expectedFilter: filter, urlWritesEnabled: false },
        filterToApply: filter,
      };
    }

    case 'filterSettled': {
      if (!event.hasInspection) {
        return { state: { ...state, urlWritesEnabled: false }, filterToApply: null };
      }

      if (event.debouncedFilter === state.expectedFilter) {
        return { state: { ...state, urlWritesEnabled: true }, filterToApply: null };
      }

      return { state, filterToApply: null };
    }

    default:
      throw new Error(`Unknown filter sync event: ${/** @type {FilterSyncEvent} */ (event).type}`);
  }
}
