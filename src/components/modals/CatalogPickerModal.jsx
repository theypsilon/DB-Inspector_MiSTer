import { memo, useMemo } from 'react';
import DatabasePickerModal from './DatabasePickerModal.jsx';
import { findUpdateAllDefaultKeys } from '../../lib/selection.js';

/** @import { SessionDatabase } from '../../lib/combinedFilters.js' */
/** @import { CatalogEntry } from '../../lib/database.js' */
/** @import { ChoiceEntry } from '../../lib/selection.js' */
/** @import { AppState } from '../../model/appModel.js' */

const CATALOG_SEARCH = {
  id: 'catalog-modal-search',
  label: 'Search catalog',
  placeholder: 'Search by ID, title, or URL',
};
/** The catalog opens with nothing selected. @type {string[]} */
const NO_KEYS = [];

/**
 * @typedef {object} CatalogPickerModalProps
 * @property {CatalogEntry[]} options the catalog's entries
 * @property {AppState['runtimeCatalog']['status']} status
 * @property {string} error
 * @property {SessionDatabase[]} loadedDatabases
 * @property {() => void} onClose
 * @property {(entries: ChoiceEntry[]) => void} onOpenDatabases
 * @property {(entries: ChoiceEntry[]) => void} onCompareDatabases compares two that share a db_id
 */
const CatalogPickerModal = memo(/** @param {CatalogPickerModalProps} props */ function CatalogPickerModal({
  options,
  status,
  error,
  loadedDatabases,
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
      onClose={onClose}
      onOpen={onOpenDatabases}
      onCompare={onCompareDatabases}
    />
  );
});

export default CatalogPickerModal;
