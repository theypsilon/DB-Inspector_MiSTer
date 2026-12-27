import { useLayoutEffect, useRef } from 'react';
import { EntryIcon } from './explorer/ExplorerIcons.jsx';
import { splitNameEnd } from '../lib/explorer.js';
import { describeStagedUploads } from '../lib/uploads.js';

/**
 * The files and folders chosen or dropped, waiting in the Upload card to be opened: each on one line
 * with the explorer's file or folder icon, its name, its size, what it holds (the whole sentence in its tooltip) and a bar along its
 * bottom that fills as it is read, then fades away; then Add files, Clear, Compare, when they hold as many
 * databases as can be compared, and Open, which says what it opens (see describeStagedUploads).
 * @param {{
 *   uploads: any[],
 *   maxCompared?: number,
 *   onAddFiles: () => void,
 *   onRemove: (id: number) => void,
 *   onClear: () => void,
 *   onCompare?: () => void,
 *   onOpen: () => void,
 * }} props
 */
function StagedUploads({ uploads, maxCompared, onAddFiles, onRemove, onClear, onCompare, onOpen }) {
  const { rows, action, compare, summary } = describeStagedUploads(uploads, { maxCompared });
  const listRef = useRef(/** @type {HTMLUListElement | null} */ (null));
  // A removed item's place: the remove button now there, or the last one, takes the focus.
  const focusAfterRemove = useRef(/** @type {number | null} */ (null));
  useLayoutEffect(() => {
    const index = focusAfterRemove.current;
    focusAfterRemove.current = null;
    const buttons = listRef.current?.querySelectorAll('.staged-upload-remove') ?? [];
    if (index !== null && buttons.length) {
      /** @type {HTMLElement} */ (buttons[Math.min(index, buttons.length - 1)]).focus();
    }
  }, [uploads]);

  return (
    <div className="staged-uploads">
      <ul ref={listRef} className="staged-upload-list" aria-label="Files and folders to open">
        {rows.map((row, index) => (
          <li key={row.id} className={`staged-upload staged-upload-${row.tone}${row.tone === 'busy' ? '' : ' staged-upload-done'}`}>
            <EntryIcon kind={row.kind} />
            <span className="sr-only">{row.kind === 'folder' ? 'Folder' : 'File'}</span>
            <StagedUploadName name={row.name} />
            {row.size ? <span className="staged-upload-size">{row.size}</span> : null}
            <span className="staged-upload-status" title={row.detail}>
              {row.status}
            </span>
            <button
              type="button"
              className="staged-upload-remove"
              aria-label={`Remove ${row.name}`}
              onClick={() => {
                focusAfterRemove.current = index;
                onRemove(row.id);
              }}
            >
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
            {/* Along the row's bottom edge; once the item is read, it fades away, and what it holds says
                the rest. */}
            <div
              className="staged-upload-bar"
              role="progressbar"
              aria-hidden={row.tone === 'busy' ? undefined : true}
              aria-label={`Reading ${row.name}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={row.progress === null ? undefined : Math.round(row.progress * 100)}
              data-indeterminate={row.progress === null ? '' : undefined}
            >
              <span
                className="staged-upload-fill"
                style={/** @type {import('react').CSSProperties} */ ({ '--progress': row.progress ?? 0 })}
              />
            </div>
          </li>
        ))}
      </ul>
      <p className="sr-only" aria-live="polite">
        {summary}
      </p>
      <div className="staged-upload-actions">
        <button type="button" className="secondary-button" onClick={onAddFiles}>
          Add files
        </button>
        <button type="button" className="secondary-button" onClick={onClear}>
          Clear
        </button>
      </div>
      {compare ? (
        <button type="button" className="secondary-button" onClick={onCompare}>
          {compare.label}
        </button>
      ) : null}
      <button type="button" className="staged-upload-open" disabled={action.disabled} onClick={onOpen}>
        {action.label}
      </button>
    </div>
  );
}

// A name cut short gives way from its start, so its end, which tells files apart, stays (see
// splitNameEnd, as the explorer's rows do).
/** @param {{ name: string }} props */
function StagedUploadName({ name }) {
  const { start, end } = splitNameEnd(name);
  return (
    <span className="staged-upload-name" title={name}>
      {start ? <span className="staged-upload-name-start">{start}</span> : null}
      <span className="staged-upload-name-end">{end}</span>
    </span>
  );
}

export default StagedUploads;
