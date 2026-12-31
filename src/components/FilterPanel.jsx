import CollapsibleSection from './ui/CollapsibleSection.jsx';
import FilterInput from './FilterInput.jsx';
import FilterHelp from './FilterHelp.jsx';
import FilterResults from './FilterResults.jsx';

/** @import { FilterHelpProps } from './FilterHelp.jsx' */
/** @import { FilterResultsProps } from './FilterResults.jsx' */

/**
 * The FILTER box of a single database, or the one compared databases share, with its terms to choose
 * from, its help text, and the resulting counts and size estimate. `note` says more about what it
 * applies to.
 * @param {{
 *   filterInput: string,
 *   onFilterInputChange: (filter: string) => void,
 *   canReset: boolean,
 *   onReset: () => void,
 *   onBrowseTerms: () => void,
 *   defaultFilter?: string | null,
 *   note?: string,
 * } & FilterHelpProps & FilterResultsProps} props
 */
function FilterPanel({
  filterInput,
  onFilterInputChange,
  canReset,
  onReset,
  onBrowseTerms,
  hasEssentialHint,
  hasUntaggedItems,
  onSearchEssential,
  defaultFilter = '',
  note = '',
  filterPending,
  summary,
  storageSummary,
  clusterSizeBytes,
  onClusterSizeChange,
}) {
  return (
    <CollapsibleSection
      label="FILTER"
      title="Enter terms to filter by"
      defaultOpen
      className="filter-panel"
      anchor="filter"
    >
      <div className="filter-toolbar">
        <div className="catalog-search">
          <FilterInput id="inspection-filter" label="FILTER" value={filterInput} onChange={onFilterInputChange} />
        </div>
        <div className="button-row filter-toolbar-actions">
          <button type="button" className="secondary-button" onClick={onBrowseTerms}>
            Terms
          </button>
          {canReset ? (
            <button
              type="button"
              className="secondary-button"
              onClick={onReset}
            >
              Clear
            </button>
          ) : null}
        </div>
      </div>
      {note ? <p className="helper-copy">{note}</p> : null}
      <FilterHelp
        hasEssentialHint={hasEssentialHint}
        hasUntaggedItems={hasUntaggedItems}
        onSearchEssential={onSearchEssential}
      />
      {defaultFilter ? (
        <p className="helper-copy">
          Database default: <code>{defaultFilter}</code>.
        </p>
      ) : null}
      <FilterResults
        filterPending={filterPending}
        summary={summary}
        storageSummary={storageSummary}
        clusterSizeBytes={clusterSizeBytes}
        onClusterSizeChange={onClusterSizeChange}
      />
    </CollapsibleSection>
  );
}

export default FilterPanel;
