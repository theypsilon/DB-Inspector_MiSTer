import { useEffect } from 'react';
import ModalFrame from './ModalFrame.jsx';
import CompareChooser, { focusCompareSearch } from '../CompareChooser.jsx';
import useFileDropzone from '../../hooks/useFileDropzone.js';
import { describeCompareStatus } from '../../lib/compareChooser.js';

/** @import { AppModel } from '../../model/appModel.js' */
/** @import { CompareState } from '../../model/compareTool.js' */
/** @import { CompareCatalog } from '../CompareChooser.jsx' */

/**
 * The chooser over a comparison, with the compared databases in the first places, to add others or take
 * some out. Files can be dropped anywhere on it.
 * @param {{
 *   compare: CompareState,
 *   catalog: CompareCatalog,
 *   actions: AppModel['compare'],
 * }} props
 */
function AddComparedModal({ compare, catalog, actions }) {
  const status = describeCompareStatus(compare.items);
  const dropzone = useFileDropzone(actions.addDrop);
  // The search has the focus at first, and closing gives it back to what opened the dialog.
  useEffect(() => {
    const opener = document.activeElement;
    focusCompareSearch();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <ModalFrame
      label="Compare"
      title="Add a database"
      className="picker-panel"
      overlayProps={dropzone.dropzoneProps}
      onClose={actions.closeAdding}
      footer={
        <>
          <p className="compare-status" role="status">
            {status.text}
          </p>
          <button type="button" className="secondary-button" onClick={actions.closeAdding}>
            Cancel
          </button>
          <button type="button" className="compare-button" disabled={!status.ready} onClick={actions.compareChosen}>
            Compare
          </button>
        </>
      }
    >
      <CompareChooser compare={compare} catalog={catalog} actions={actions} dropzone={dropzone} />
    </ModalFrame>
  );
}

export default AddComparedModal;
