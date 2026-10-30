import { useLayoutEffect, useRef } from 'react';
import { describeStagedUploads } from '../lib/uploads.js';

/**
 * The files and folders chosen or dropped, waiting in the Upload card to be opened: each with its
 * name, its size, a bar that fills as it is read, and what it holds; then Add files, Clear, and
 * Open, which says what it opens (see describeStagedUploads).
 * @param {{
 *   uploads: any[],
 *   onAddFiles: () => void,
 *   onRemove: (id: number) => void,
 *   onClear: () => void,
 *   onOpen: () => void,
 * }} props
 */
function StagedUploads({ uploads, onAddFiles, onRemove, onClear, onOpen }) {
  const { rows, action, summary } = describeStagedUploads(uploads);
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
          <li key={row.id} className={`staged-upload staged-upload-${row.tone}`}>
            <div className="staged-upload-head">
              <span className={`staged-upload-kind staged-upload-kind-${row.kind}`}>{row.kind === 'folder' ? 'DIR' : 'FILE'}</span>
              <span className="staged-upload-name" title={row.name}>
                {row.name}
              </span>
              {row.size ? <span className="staged-upload-size">{row.size}</span> : null}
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
            </div>
            <div
              className="staged-upload-bar"
              role="progressbar"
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
            <p className="staged-upload-status">{row.status}</p>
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
      <button type="button" className="staged-upload-open" disabled={action.disabled} onClick={onOpen}>
        {action.label}
      </button>
    </div>
  );
}

export default StagedUploads;
