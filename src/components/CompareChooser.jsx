import { useEffect, useMemo, useRef } from 'react';
import DatabaseOption from './modals/DatabaseOption.jsx';
import EmptyState from './ui/EmptyState.jsx';
import RemoveIcon from './ui/RemoveIcon.jsx';
import { breakableId } from './ui/breakableId.jsx';
import { describeComparePlaces, describeCompareStatus, findChosenKeys } from '../lib/compareChooser.js';
import { filterPickerEntries } from '../lib/pickerSelection.js';
import { UPLOAD_ACCEPT, takeChosenFiles } from '../lib/uploads.js';
import { isTouchDevice } from '../lib/utils.js';

/** @import { Dropzone } from '../hooks/useFileDropzone.js' */
/** @import { CompareItem, CompareSource } from '../lib/compareChooser.js' */
/** @import { CatalogEntry } from '../lib/database.js' */
/** @import { ChoiceEntry } from '../lib/selection.js' */
/** @import { AppModel, AppState } from '../model/appModel.js' */
/** @import { CompareState } from '../model/compareTool.js' */

const SEARCH_ID = 'compare-search';

// Chooses the databases to compare: from the catalog, by their URL, or from files. Compare's page shows
// it until there is something to compare (ComparePanel), and over a comparison, to add another
// database, it is a dialog (AddComparedModal).

/** @typedef {{ options: CatalogEntry[], status: AppState['runtimeCatalog']['status'], error: string }} CompareCatalog */

/** Gives the focus to the chooser's search, but on touch screens, where it would bring the keyboard over the page. */
export function focusCompareSearch() {
  if (!isTouchDevice) {
    document.getElementById(SEARCH_ID)?.focus({ preventScroll: true });
  }
}

// The databases chosen so far, each with the mark and color it gets in the comparison, and the places
// still empty.
/** @param {{ places: ReturnType<typeof describeComparePlaces>, onRemove: (id: number) => void }} props */
function ComparePlaces({ places, onRemove }) {
  return (
    <ul className="compare-places" aria-label="Databases to compare">
      {places.map(({ item, group, name, from }, index) => (
        <li
          key={item?.id ?? `empty-${index}`}
          className={item ? 'compare-place' : 'compare-place compare-place-empty'}
          style={group?.colors}
        >
          {group ? (
            <span className="diff-mark diff-mark-group" aria-hidden="true">
              {group.mark}
            </span>
          ) : null}
          {item ? (
            <>
              <div className="compare-place-database">
                {name ? <strong className="db-chip">{breakableId(name)}</strong> : null}
                <span className="compare-place-from" title={from}>
                  {item.database ? from : `Reading ${from}…`}
                </span>
              </div>
              <button
                type="button"
                className="comparison-remove"
                aria-label={`Remove ${name || from}`}
                title="Remove"
                onClick={() => onRemove(item.id)}
              >
                <RemoveIcon />
              </button>
            </>
          ) : (
            <span>{group ? 'Choose a database' : 'Add another'}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

// The databases of the catalog, or of the list or files opened in its place, with the chosen ones
// checked. When every place is taken (`full`), only those can be pressed, to take them out.
/**
 * @param {{
 *   source: CompareSource | null,
 *   catalog: CompareCatalog,
 *   items: CompareItem[],
 *   full: boolean,
 *   search: string,
 *   onSearchChange: (search: string) => void,
 *   onToggle: (entry: ChoiceEntry) => void,
 *   onShowCatalog: () => void,
 * }} props
 */
function CompareChoices({ source, catalog, items, full, search, onSearchChange, onToggle, onShowCatalog }) {
  const entries = source ? source.entries : catalog.options;
  const shown = useMemo(() => filterPickerEntries(entries, search.trim().toLowerCase()), [entries, search]);
  const chosenKeys = useMemo(() => findChosenKeys(entries, items), [entries, items]);
  const status = source ? 'ready' : catalog.status;

  return (
    <div className="compare-listed">
      <div className="compare-search">
        <div className="compare-search-head">
          <label className="field-label" htmlFor={SEARCH_ID}>
            {source ? (
              <>
                Databases in <code className="compare-source">{source.label}</code>
              </>
            ) : (
              'Catalog'
            )}
          </label>
          {source ? (
            <button type="button" className="inline-action-button" onClick={onShowCatalog}>
              Back to the catalog
            </button>
          ) : null}
          <p className="catalog-count">
            {status === 'ready' ? `${shown.length} of ${entries.length} entries` : 'Catalog unavailable'}
          </p>
        </div>
        <input
          id={SEARCH_ID}
          type="search"
          placeholder="Search by ID, title, or URL"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
        />
      </div>
      {status === 'loading' ? <p className="helper-copy">Loading catalog entries.</p> : null}
      {status === 'error' ? <p className="status error">{catalog.error}</p> : null}
      {status === 'ready' ? (
        shown.length ? (
          <div className="catalog-list modal-list" role="group" aria-label={source ? 'Databases to choose from' : 'Catalog results'}>
            {shown.map((entry) => (
              <DatabaseOption
                key={entry.key}
                entry={entry}
                selected={chosenKeys.has(entry.key)}
                disabled={full && !chosenKeys.has(entry.key)}
                onToggle={() => onToggle(entry)}
              />
            ))}
          </div>
        ) : (
          <EmptyState message="No entries match the current search." />
        )
      ) : null}
    </div>
  );
}

/**
 * The places of the databases to compare (see describeComparePlaces), what could not be opened, and the
 * ways to add one. Files dropped anywhere on what holds it are added too: `dropzone` is its.
 * @param {{
 *   compare: CompareState,
 *   catalog: CompareCatalog,
 *   actions: AppModel['compare'],
 *   dropzone: Dropzone,
 * }} props
 */
function CompareChooser({ compare: { items, url, source, search, error }, catalog, actions, dropzone }) {
  const { full } = describeCompareStatus(items);
  const fileInputRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  // Remove and Back to the catalog are gone once pressed: the search takes the focus they had.
  const pressedRef = useRef(false);
  useEffect(() => {
    if (pressedRef.current) {
      pressedRef.current = false;
      focusCompareSearch();
    }
  }, [items, source]);

  return (
    <>
      <div className="compare-chosen">
        <ComparePlaces
          places={describeComparePlaces(items)}
          onRemove={(id) => {
            pressedRef.current = true;
            actions.removeItem(id);
          }}
        />
        {error ? (
          <p className="status error compare-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="compare-ways">
          <form
            className="compare-url"
            onSubmit={(event) => {
              event.preventDefault();
              actions.addUrl();
            }}
          >
            <label className="field-label" htmlFor="compare-url">
              URL
            </label>
            <input
              id="compare-url"
              type="url"
              placeholder="https://example.com/custom-db.ini.zip"
              value={url}
              onChange={(event) => actions.setUrl(event.target.value)}
            />
            <button type="submit" className="secondary-button" disabled={full}>
              Add
            </button>
          </form>
          <div
            className={[
              'compare-files',
              dropzone.isDragActive && !full ? 'dropzone-active' : '',
              dropzone.isDropPulseActive ? 'dropzone-drop-feedback' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <button type="button" className="dropzone-surface" disabled={full} onClick={() => fileInputRef.current?.click()}>
              Choose files, or drop them here
            </button>
            <input
              ref={fileInputRef}
              className="hidden-input"
              type="file"
              multiple
              accept={UPLOAD_ACCEPT}
              aria-label="Files to compare"
              onChange={(event) => actions.addFiles(takeChosenFiles(event.target))}
            />
          </div>
        </div>
      </div>
      <CompareChoices
        key={source ? source.label : ''}
        source={source}
        catalog={catalog}
        items={items}
        full={full}
        search={search}
        onSearchChange={actions.setSearch}
        onToggle={actions.toggleEntry}
        onShowCatalog={() => {
          pressedRef.current = true;
          actions.showCatalog();
        }}
      />
    </>
  );
}

export default CompareChooser;
