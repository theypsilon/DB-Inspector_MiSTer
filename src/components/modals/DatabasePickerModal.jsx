import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import ModalFrame from './ModalFrame.jsx';
import DatabaseOption, { ApproximateDbIdLabel } from './DatabaseOption.jsx';
import DbIdConflictModal from './DbIdConflictModal.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import useDebouncedValue from '../../hooks/useDebouncedValue.js';
import { findLoadedKeys } from '../../lib/selection.js';
import {
  listedPickerEntries,
  openButtonLabel,
  pickerToggleAllLabel,
  reducePickerSelection,
  selectedPickerEntries,
  startPickerSelection,
  summarizePickerSelection,
} from '../../lib/pickerSelection.js';
import { runAfterNextPaint, FILTER_INPUT_DEBOUNCE_MS } from '../../lib/utils.js';

/** @import { ReactNode } from 'react' */
/** @import { SessionDatabase } from '../../lib/combinedFilters.js' */
/** @import { PickerAction } from '../../lib/pickerSelection.js' */
/** @import { Choice, ChoiceEntry } from '../../lib/selection.js' */
/** @import { AppState } from '../../model/appModel.js' */

/** @param {number} count */
function countDatabases(count) {
  return count === 1 ? '1 database' : `${count} databases`;
}

// Chooses databases to open, from the catalog or a database list. Each selected database has its
// own db_id: choosing one whose db_id is taken asks whether it should replace the selected one, or be
// compared with it.
// `presets` are extra buttons that replace the selection with their `keys`, and `preferredKeys`
// decide which database of a db_id "Select all" picks; while searching, it selects the databases
// shown ("Select shown"), adding them to the selection. The list fills the dialog and is what
// scrolls; the summary names the first few selected databases, and reviewing the selection lists
// only the selected ones.
/**
 * @typedef {object} DatabasePickerModalProps
 * @property {string} label
 * @property {string} title
 * @property {ChoiceEntry[]} entries
 * @property {AppState['runtimeCatalog']['status']} [status]
 * @property {string} [error]
 * @property {Choice['search']} search
 * @property {string[]} initialSelectedKeys
 * @property {string[]} preferredKeys
 * @property {{ label: string, keys: string[] }[]} presets
 * @property {SessionDatabase[]} loadedDatabases
 * @property {string} listLabel
 * @property {string} emptyMessage
 * @property {ReactNode} [intro]
 * @property {() => void} onClose
 * @property {(entries: ChoiceEntry[]) => void} onOpen
 * @property {(entries: ChoiceEntry[]) => void} onCompare compares the two databases of a db_id conflict
 */
const DatabasePickerModal = memo(/** @param {DatabasePickerModalProps} props */ function DatabasePickerModal({
  label,
  title,
  entries,
  status = 'ready',
  error = '',
  search,
  initialSelectedKeys,
  preferredKeys,
  presets,
  loadedDatabases,
  listLabel,
  emptyMessage,
  intro,
  onClose,
  onOpen,
  onCompare,
}) {
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query.trim().toLowerCase(), FILTER_INPUT_DEBOUNCE_MS);
  const [selection, setSelection] = useState(() => startPickerSelection(initialSelectedKeys));
  const [selectionStart, setSelectionStart] = useState(initialSelectedKeys);
  // While reviewing the selection: the keys selected when the review started.
  const [reviewKeys, setReviewKeys] = useState(/** @type {Set<string> | null} */ (null));
  const listRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const { selectedKeys, conflict } = selection;
  const ready = status === 'ready';

  // A new list of entries starts from its own initial selection.
  if (selectionStart !== initialSelectedKeys) {
    setSelectionStart(initialSelectedKeys);
    setSelection(startPickerSelection(initialSelectedKeys));
    setReviewKeys(null);
  }

  /** @param {PickerAction} action */
  function dispatch(action) {
    setSelection((current) => reducePickerSelection(current, action, { entries, preferredKeys }));
  }

  useEffect(() => {
    if (!conflict) {
      return undefined;
    }

    /** Escape cancels only the conflict question, not the picker behind it. @param {KeyboardEvent} event */
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setSelection((current) => reducePickerSelection(current, { type: 'cancelConflict' }, { entries: [] }));
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [conflict]);

  const listedEntries = useMemo(
    () => listedPickerEntries(entries, { query: debouncedQuery, reviewKeys }),
    [debouncedQuery, entries, reviewKeys],
  );
  const selectedEntries = useMemo(() => selectedPickerEntries(entries, selection), [entries, selection]);
  const summary = useMemo(() => summarizePickerSelection(selectedEntries), [selectedEntries]);
  const toggleAllLabel = useMemo(
    () => pickerToggleAllLabel(entries, listedEntries, selection),
    [entries, listedEntries, selection],
  );
  const loadedKeys = useMemo(() => findLoadedKeys(entries, loadedDatabases), [entries, loadedDatabases]);
  const hasApproximateDbIds = useMemo(() => entries.some((entry) => entry.dbIdApproximate), [entries]);

  /**
   * Lists only the selected databases (or all of them again), from the top of the list.
   * @param {Set<string> | null} keys
   */
  function review(keys) {
    setReviewKeys(keys);
    listRef.current?.scrollTo({ top: 0 });
  }

  /**
   * Closes the picker, then opens what was chosen, or compares the two of a conflict.
   * @param {ChoiceEntry[]} entriesToOpen
   * @param {(entries: ChoiceEntry[]) => void} open
   */
  function leaveWith(entriesToOpen, open) {
    flushSync(() => {
      onClose();
    });
    runAfterNextPaint(() => {
      open(entriesToOpen);
    });
  }

  return (
    <>
      <ModalFrame
        label={label}
        title={title}
        className="picker-panel"
        onClose={onClose}
        footer={
          <>
            <button type="button" className="secondary-button" onClick={onClose}>
              Close
            </button>
            <button type="button" onClick={() => leaveWith(selectedEntries, onOpen)} disabled={!selectedEntries.length}>
              {openButtonLabel(selectedEntries.length)}
            </button>
          </>
        }
      >
        {intro}
        <div className="modal-toolbar picker-toolbar">
          <div className="catalog-search">
            <label className="field-label" htmlFor={search.id}>
              {search.label}
            </label>
            <input
              id={search.id}
              type="search"
              placeholder={search.placeholder}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              disabled={!ready}
            />
          </div>
          <div className="button-row picker-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => dispatch({ type: 'toggleAll', shown: listedEntries })}
              disabled={!ready || !listedEntries.length}
            >
              {toggleAllLabel}
            </button>
            {presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="secondary-button"
                onClick={() => dispatch({ type: 'preset', keys: preset.keys })}
                disabled={!ready || !preset.keys.length}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <p className="catalog-count">
            {ready ? `${listedEntries.length} of ${entries.length} entries` : 'Catalog unavailable'}
          </p>
        </div>
        {hasApproximateDbIds ? (
          <p className="helper-copy catalog-approximation-note">
            Entries marked “Approximate ID” use the folder from their database URL because their
            catalog source does not publish a database ID.
          </p>
        ) : null}
        <article className="modal-selected selection-summary">
          <div className="selection-summary-head">
            <p className="section-label">Selected</p>
            {selectedEntries.length ? (
              <strong>{countDatabases(selectedEntries.length)}</strong>
            ) : (
              <span className="helper-copy">No databases selected.</span>
            )}
            {selectedEntries.length || reviewKeys ? (
              <button
                type="button"
                className="inline-action-button selection-review"
                onClick={() => review(reviewKeys ? null : new Set(selectedKeys))}
              >
                {reviewKeys ? 'Show all entries' : 'Review selected'}
              </button>
            ) : null}
          </div>
          {selectedEntries.length ? (
            <>
              <div className="selection-chips">
                {summary.named.map((entry) => (
                  <span key={entry.key} className="selection-chip">
                    <code className="db-chip">{entry.dbId}</code>
                    {entry.dbIdApproximate ? <ApproximateDbIdLabel /> : null}
                  </span>
                ))}
                {summary.more ? (
                  <button
                    type="button"
                    className="inline-action-button selection-more"
                    onClick={() => review(new Set(selectedKeys))}
                  >
                    +{summary.more} more
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
        </article>
        {status === 'loading' ? <p className="helper-copy">Loading catalog entries.</p> : null}
        {status === 'error' ? <p className="status error">{error}</p> : null}
        {ready ? (
          listedEntries.length ? (
            <div ref={listRef} className="catalog-list modal-list" role="group" aria-label={listLabel}>
              {listedEntries.map((entry) => (
                <DatabaseOption
                  key={entry.key}
                  entry={entry}
                  selected={selectedKeys.has(entry.key)}
                  loaded={loadedKeys.has(entry.key)}
                  onToggle={() => dispatch({ type: 'toggle', entry })}
                />
              ))}
            </div>
          ) : (
            <EmptyState message={emptyMessage} />
          )
        ) : null}
      </ModalFrame>
      {conflict ? (
        <DbIdConflictModal
          selected={conflict.selected}
          incoming={conflict.incoming}
          onReplace={() => dispatch({ type: 'replaceConflict' })}
          onCompare={() => leaveWith([conflict.selected, conflict.incoming], onCompare)}
          onCancel={() => dispatch({ type: 'cancelConflict' })}
        />
      ) : null}
    </>
  );
});

export default DatabasePickerModal;
