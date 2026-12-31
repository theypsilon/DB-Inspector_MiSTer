import CompareChooser from './CompareChooser.jsx';
import CopyLinkButton from './ui/CopyLinkButton.jsx';
import useFileDropzone from '../hooks/useFileDropzone.js';
import { COMPARABLE_COUNT_IN_WORDS } from '../lib/compare.js';
import { describeCompareStatus } from '../lib/compareChooser.js';
import { buildLinkUrl } from '../lib/urlState.js';

/** @import { AppModel } from '../model/appModel.js' */
/** @import { CompareState } from '../model/compareTool.js' */
/** @import { CompareCatalog } from './CompareChooser.jsx' */

/**
 * Compare, while its databases are being chosen: the chooser, with what is missing and the button that
 * compares them, which narrow screens keep in a bar at their bottom. The whole panel takes drops. The
 * page's link names the databases chosen from a URL, to share them, or to come back.
 * @param {{
 *   compare: CompareState,
 *   catalog: CompareCatalog,
 *   actions: AppModel['compare'],
 * }} props
 */
function ComparePanel({ compare, catalog, actions }) {
  const status = describeCompareStatus(compare.items);
  const dropzone = useFileDropzone(actions.addDrop);

  return (
    <section className="panel compare-panel" {...dropzone.dropzoneProps}>
      <div>
        <p className="section-label">Databases</p>
        <div className="modal-title-row">
          <h2>Choose what to compare</h2>
          <CopyLinkButton url={buildLinkUrl({})} tooltip="Copy link" />
        </div>
        <p className="helper-copy">
          See what differs between {COMPARABLE_COUNT_IN_WORDS} databases, or versions of one: their files, folders,
          archives and details.
        </p>
      </div>
      <CompareChooser compare={compare} catalog={catalog} actions={actions} dropzone={dropzone} />
      <div className="compare-bar">
        <p className="compare-status" role="status">
          {status.text}
        </p>
        <button type="button" className="compare-button" disabled={!status.ready} onClick={actions.compareChosen}>
          Compare
        </button>
      </div>
    </section>
  );
}

export default ComparePanel;
