import { useEffect, useRef } from 'react';

/**
 * Waits for the database to compare the loaded ones with: the next one opened, from any of the page's
 * cards or, from here, from the catalog. `loadedDbIds` say their place when some share one (`nameDatabases`).
 * @param {{ loadedDbIds: string[], catalogReady: boolean, onBrowseCatalog: () => void, onCancel: () => void }} props
 */
function CompareNextPanel({ loadedDbIds, catalogReady, onBrowseCatalog, onCancel }) {
  // The button that opened this panel gives it the focus.
  const actionsRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  useEffect(() => {
    /** @type {HTMLButtonElement | null} */ (actionsRef.current?.querySelector('button:not(:disabled)'))?.focus();
  }, []);

  return (
    <section className="panel source-panel compare-next-panel" aria-label="Compare">
      <div>
        <p className="section-label">Compare</p>
        <h2>Choose what to compare it with</h2>
      </div>
      <p className="helper-copy">
        The next database you open is compared with{' '}
        {loadedDbIds.map((name, index) => (
          <span key={index}>
            {index ? (index === loadedDbIds.length - 1 ? ' and ' : ', ') : null}
            <code>{name}</code>
          </span>
        ))}
        : drop its file above, enter its URL, or choose it from the catalog.
      </p>
      <div ref={actionsRef} className="button-row">
        <button type="button" className="compare-button" onClick={onBrowseCatalog} disabled={!catalogReady}>
          Choose from the catalog
        </button>
        <button type="button" className="secondary-button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}

export default CompareNextPanel;
