import { formatFilterPromptValue } from '../../lib/filterDefaults.js';
import { describePickerEntry } from '../../lib/pickerSelection.js';
import { updateTooltipPlacement } from '../../lib/utils.js';

/** @import { ChoiceEntry } from '../../lib/selection.js' */

const APPROXIMATE_DB_ID_TOOLTIP =
  'The real database ID will be determined when the database is opened.';

export function ApproximateDbIdLabel() {
  return (
    <span
      className="catalog-id-approximation info-hint"
      aria-label={`Approximate ID. ${APPROXIMATE_DB_ID_TOOLTIP}`}
      onMouseEnter={(event) => updateTooltipPlacement(event.currentTarget)}
    >
      Approximate ID
      <span className="info-tip" role="tooltip">
        {APPROXIMATE_DB_ID_TOOLTIP}
      </span>
    </span>
  );
}

/**
 * A database to choose from the catalog, a list or uploaded files: its db_id, its title, where it comes
 * from, and the filter its list gives it. `disabled` while it cannot be chosen.
 * @param {{ entry: ChoiceEntry, selected: boolean, loaded?: boolean, disabled?: boolean, onToggle: () => void }} props
 */
function DatabaseOption({ entry, selected, loaded = false, disabled = false, onToggle }) {
  return (
    <label className={['catalog-option', selected && 'catalog-option-selected', disabled && 'catalog-option-disabled'].filter(Boolean).join(' ')}>
      <div className="catalog-option-head">
        <input
          type="checkbox"
          className="catalog-option-check"
          checked={selected}
          disabled={disabled}
          onChange={onToggle}
          aria-label={describePickerEntry(entry)}
        />
        <div className="catalog-id-row">
          <code>{entry.dbId}</code>
          {entry.dbIdApproximate ? <ApproximateDbIdLabel /> : null}
          {loaded ? <span className="catalog-loaded-badge">Loaded</span> : null}
        </div>
        <strong>{entry.title ?? 'Database'}</strong>
      </div>
      {entry.dbUrl ? <span className="catalog-option-url">{entry.dbUrl}</span> : null}
      {entry.origin ? (
        <span className="catalog-option-origin">
          From <code>{entry.origin}</code>
        </span>
      ) : null}
      {entry.sectionFilter != null ? (
        <span className="catalog-option-filter">
          Own filter: <code>{formatFilterPromptValue(entry.sectionFilter)}</code>
        </span>
      ) : null}
    </label>
  );
}

export default DatabaseOption;
