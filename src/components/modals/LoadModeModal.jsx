import { memo } from 'react';
import ModalFrame from './ModalFrame.jsx';
import { MAX_COMPARED_DATABASES } from '../../lib/compare.js';

// Asked before opening databases while others are loaded: open them alone, replacing the loaded
// ones, or combine or compare them with the loaded ones. Compared databases are not combined with
// more (`canCombine`), and only so many can be compared (`canCompare`, `maxCompared`). The db_ids of
// `loadedDbIds` say their place when compared databases share one (`nameDatabases`).
/**
 * @typedef {object} LoadModeModalProps
 * @property {string[]} loadedDbIds
 * @property {number} [incomingCount]
 * @property {boolean} [canCombine]
 * @property {boolean} [canCompare]
 * @property {number} [maxCompared]
 * @property {() => void} onLoadAlone
 * @property {() => void} onCombine
 * @property {() => void} onCompare
 * @property {() => void} onCancel
 */
const LoadModeModal = memo(/** @param {LoadModeModalProps} props */ function LoadModeModal({
  loadedDbIds,
  incomingCount = 1,
  canCombine = true,
  canCompare = false,
  maxCompared = MAX_COMPARED_DATABASES,
  onLoadAlone,
  onCombine,
  onCompare,
  onCancel,
}) {
  const one = incomingCount === 1;
  const incoming = one ? 'the new database' : `the ${incomingCount} selected databases`;
  const loaded = loadedDbIds.length === 1 ? 'it' : 'them';
  return (
    <ModalFrame
      label="Open database"
      title={
        canCombine
          ? 'Combine with the loaded databases?'
          : canCompare
            ? 'Compare with the loaded databases?'
            : 'Close the comparison?'
      }
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="secondary-button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={canCombine || canCompare ? 'secondary-button' : undefined} onClick={onLoadAlone}>
            Load alone
          </button>
          {canCompare ? (
            <button type="button" className={canCombine ? 'secondary-button' : undefined} onClick={onCompare}>
              Compare
            </button>
          ) : null}
          {canCombine ? (
            <button type="button" onClick={onCombine}>
              Combine
            </button>
          ) : null}
        </>
      }
    >
      <p className="helper-copy">
        {loadedDbIds.length === 1 ? 'This database is' : 'These databases are'} already loaded:{' '}
        {loadedDbIds.map((name, index) => (
          <span key={name}>
            {index ? ', ' : null}
            <code>{name}</code>
          </span>
        ))}
        .
      </p>
      {canCombine ? (
        <p className="helper-copy">
          Load {incoming} alone to replace {loaded}, or combine them to inspect everything together. Paths
          that more than one database would install are then listed as collisions.
          {canCompare ? ' Or compare them, to see what differs between them.' : null}
        </p>
      ) : canCompare ? (
        <p className="helper-copy">
          Load {incoming} alone to replace {loaded}, or compare {one ? 'it' : 'them'} with {loaded} too.
        </p>
      ) : (
        <p className="helper-copy">
          Only {maxCompared} databases can be compared at a time. Load {incoming} alone to replace {loaded}.
        </p>
      )}
    </ModalFrame>
  );
});

export default LoadModeModal;
