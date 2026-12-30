import { memo } from 'react';
import ModalFrame from './ModalFrame.jsx';

// Asked before Clear closes the loaded databases and goes back to the start page, or, in Compare, closes
// the compared ones (`compared`) and goes back to choosing.
/**
 * @typedef {object} ClearDatabasesModalProps
 * @property {string[]} loadedDbIds
 * @property {boolean} [compared]
 * @property {() => void} onClear
 * @property {() => void} onCancel
 */
const ClearDatabasesModal = memo(/** @param {ClearDatabasesModalProps} props */ function ClearDatabasesModal({
  loadedDbIds,
  compared = false,
  onClear,
  onCancel,
}) {
  const one = loadedDbIds.length === 1;
  const kind = compared ? 'compared' : 'loaded';
  return (
    <ModalFrame
      label="Clear"
      title={one ? 'Clear the loaded database?' : `Clear the ${kind} databases?`}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="secondary-button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" onClick={onClear}>
            Clear
          </button>
        </>
      }
    >
      <p className="helper-copy">
        {one ? (
          <>
            This closes <code>{loadedDbIds[0]}</code> and its filter
          </>
        ) : (
          `This closes the ${loadedDbIds.length} ${kind} databases and their ${compared ? 'filter' : 'filters'}`
        )}
        , and goes back to {compared ? 'choosing what to compare' : 'the start page'}.
      </p>
    </ModalFrame>
  );
});

export default ClearDatabasesModal;
