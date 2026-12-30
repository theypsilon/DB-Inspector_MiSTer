import { useEffect, useMemo, useRef, useState } from 'react';
import ModalFrame from './ModalFrame.jsx';
import DatabaseOption from './DatabaseOption.jsx';
import CopyLinkButton from '../ui/CopyLinkButton.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import RemoveIcon from '../ui/RemoveIcon.jsx';
import { breakableId } from '../ui/breakableId.jsx';
import useFileDropzone from '../../hooks/useFileDropzone.js';
import { compareDialogLink, describeComparePlaces, describeCompareStatus, findChosenKeys } from '../../lib/compareDialog.js';
import { filterPickerEntries } from '../../lib/pickerSelection.js';
import { UPLOAD_ACCEPT, takeChosenFiles } from '../../lib/uploads.js';
import { buildLinkUrl } from '../../lib/urlState.js';
import { isTouchDevice } from '../../lib/utils.js';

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
 *   source: import('../../lib/compareDialog.js').CompareSource | null,
 *   catalog: { options: any[], status: string, error: string },
 *   items: import('../../lib/compareDialog.js').CompareItem[],
 *   full: boolean,
 *   searchRef: import('react').Ref<HTMLInputElement>,
 *   onToggle: (entry: any) => void,
 *   onShowCatalog: () => void,
 * }} props
 */
function CompareChoices({ source, catalog, items, full, searchRef, onToggle, onShowCatalog }) {
  const [query, setQuery] = useState('');
  const entries = source ? source.entries : catalog.options;
  const shown = useMemo(() => filterPickerEntries(entries, query.trim().toLowerCase()), [entries, query]);
  const chosenKeys = useMemo(() => findChosenKeys(entries, items), [entries, items]);
  const status = source ? 'ready' : catalog.status;

  return (
    <>
      <div className="compare-search">
        <div className="compare-search-head">
          <label className="field-label" htmlFor="compare-search">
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
          id="compare-search"
          ref={searchRef}
          type="search"
          placeholder="Search by ID, title, or URL"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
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
    </>
  );
}

/**
 * Chooses the databases to compare: from the catalog, by their URL, or from files, chosen or dropped
 * anywhere on the dialog. Each takes a place in the comparison (see describeComparePlaces). Its link
 * opens it again, with the databases in it that have a URL.
 * @param {{
 *   dialog: import('../../lib/compareDialog.js').CompareDialog,
 *   catalog: { options: any[], status: string, error: string },
 *   onToggleEntry: (entry: any) => void,
 *   onUrlChange: (url: string) => void,
 *   onAddUrl: () => void,
 *   onAddFiles: (files: File[]) => void,
 *   onAddDrop: (drop: any) => void,
 *   onShowCatalog: () => void,
 *   onRemove: (id: number) => void,
 *   onCompare: () => void,
 *   onClose: () => void,
 * }} props
 */
function CompareModal({
  dialog,
  catalog,
  onToggleEntry,
  onUrlChange,
  onAddUrl,
  onAddFiles,
  onAddDrop,
  onShowCatalog,
  onRemove,
  onCompare,
  onClose,
}) {
  const { items, url, source, error } = dialog;
  const status = describeCompareStatus(items);
  const dropzone = useFileDropzone(onAddDrop);
  const fileInputRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  const searchRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  // The search has the focus at first, but on touch screens, where it would bring the keyboard over
  // the dialog. Closing gives it back to what opened the dialog.
  useEffect(() => {
    const opener = document.activeElement;
    focusSearch();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);
  // Remove and Back to the catalog are gone once pressed: the search takes the focus they had.
  const pressedRef = useRef(false);
  useEffect(() => {
    if (pressedRef.current) {
      pressedRef.current = false;
      focusSearch();
    }
  }, [items, source]);

  function focusSearch() {
    if (!isTouchDevice) {
      searchRef.current?.focus({ preventScroll: true });
    }
  }

  return (
    <ModalFrame
      label="Compare"
      title="Compare databases"
      className="picker-panel"
      overlayProps={dropzone.dropzoneProps}
      headerActions={<CopyLinkButton url={buildLinkUrl(compareDialogLink(items))} tooltip="Copy link" />}
      onClose={onClose}
      footer={
        <>
          <p className="compare-status" role="status">
            {status.text}
          </p>
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="compare-button" disabled={!status.ready} onClick={onCompare}>
            Compare
          </button>
        </>
      }
    >
      <ComparePlaces
        places={describeComparePlaces(items)}
        onRemove={(id) => {
          pressedRef.current = true;
          onRemove(id);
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
            onAddUrl();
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
            onChange={(event) => onUrlChange(event.target.value)}
          />
          <button type="submit" className="secondary-button" disabled={status.full}>
            Add
          </button>
        </form>
        <div
          className={[
            'compare-files',
            dropzone.isDragActive && !status.full ? 'dropzone-active' : '',
            dropzone.isDropPulseActive ? 'dropzone-drop-feedback' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <button type="button" className="dropzone-surface" disabled={status.full} onClick={() => fileInputRef.current?.click()}>
            Choose files, or drop them here
          </button>
          <input
            ref={fileInputRef}
            className="hidden-input"
            type="file"
            multiple
            accept={UPLOAD_ACCEPT}
            aria-label="Files to compare"
            onChange={(event) => onAddFiles(takeChosenFiles(event.target))}
          />
        </div>
      </div>
      <CompareChoices
        key={source ? source.label : ''}
        source={source}
        catalog={catalog}
        items={items}
        full={status.full}
        searchRef={searchRef}
        onToggle={onToggleEntry}
        onShowCatalog={() => {
          pressedRef.current = true;
          onShowCatalog();
        }}
      />
    </ModalFrame>
  );
}

export default CompareModal;
