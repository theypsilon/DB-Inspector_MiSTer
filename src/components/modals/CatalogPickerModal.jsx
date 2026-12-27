import { memo, useMemo } from 'react';
import DatabasePickerModal from './DatabasePickerModal.jsx';
import { findUpdateAllDefaultKeys } from '../../lib/selection.js';

const CATALOG_SEARCH = {
  id: 'catalog-modal-search',
  label: 'Search catalog',
  placeholder: 'Search by ID, title, or URL',
};
// The catalog opens with nothing selected.
const NO_KEYS = [];

/**
 * @typedef {object} CatalogPickerModalProps
 * @property {any[]} options the catalog's entries
 * @property {string} status
 * @property {string} error
 * @property {any[]} loadedDatabases
 * @property {boolean} [compareNext] whether what opens is compared with the loaded databases
 * @property {number} [maxCompared]
 * @property {() => void} onClose
 * @property {(entries: any[]) => void} onOpenDatabases
 * @property {(entries: any[]) => void} onCompareDatabases compares them with each other
 */
const CatalogPickerModal = memo(/** @param {CatalogPickerModalProps} props */ function CatalogPickerModal({
  options,
  status,
  error,
  loadedDatabases,
  compareNext,
  maxCompared,
  onClose,
  onOpenDatabases,
  onCompareDatabases,
}) {
  const updateAllDefaultKeys = useMemo(() => findUpdateAllDefaultKeys(options), [options]);
  const presets = useMemo(
    () => [{ label: 'Select Update All defaults', keys: updateAllDefaultKeys }],
    [updateAllDefaultKeys],
  );

  return (
    <DatabasePickerModal
      label="Catalog"
      title="Browse database catalog"
      entries={options}
      status={status}
      error={error}
      search={CATALOG_SEARCH}
      initialSelectedKeys={NO_KEYS}
      preferredKeys={updateAllDefaultKeys}
      presets={presets}
      loadedDatabases={loadedDatabases}
      listLabel="Catalog results"
      emptyMessage="No catalog entries match the current search."
      compareNext={compareNext}
      maxCompared={maxCompared}
      onClose={onClose}
      onOpen={onOpenDatabases}
      onCompare={onCompareDatabases}
    />
  );
});

export default CatalogPickerModal;
