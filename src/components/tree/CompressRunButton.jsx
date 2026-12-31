import CompressIcon from '../ui/CompressIcon.jsx';
import { countRun, describeRun } from '../../lib/treeRuns.js';

/** @import { TreeRun } from '../../lib/treeRuns.js' */

/**
 * Compresses a run from anywhere in it: it floats at the bottom of the screen while the run's bar is above.
 * @param {{ run: TreeRun, onCompress: () => void }} props
 */
export default function CompressRunButton({ run, onCompress }) {
  return (
    <div className="compress-run-track">
      <button type="button" className="compress-run" style={run.group.colors} title={describeRun(run)} onClick={onCompress}>
        <CompressIcon />
        <span className="diff-mark diff-mark-group" aria-hidden="true">
          {run.group.mark}
        </span>
        <span className="compress-run-text">
          Compress <span className="compress-run-count">{countRun(run)}</span>
        </span>
      </button>
    </div>
  );
}
