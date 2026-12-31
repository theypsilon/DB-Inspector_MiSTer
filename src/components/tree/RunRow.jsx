import { memo } from 'react';
import CompressIcon from '../ui/CompressIcon.jsx';
import { buildTreeDepthStyle, buildTreeGuideStyle } from '../../lib/treeLayout.js';
import { countRun, describeRun } from '../../lib/treeRuns.js';

/** @import { CSSProperties, Ref } from 'react' */
/** @import { TreeRun } from '../../lib/treeRuns.js' */

/**
 * The bar over a run of compared entries (see treeRuns.js): how many there are and whose. All of it is
 * the button that compresses them into the bar, or shows them again.
 * @typedef {object} RunRowProps
 * @property {TreeRun} run
 * @property {boolean} compressed
 * @property {(rowId: string) => void} onToggle
 * @property {Ref<HTMLDivElement>} [containerRef]
 * @property {CSSProperties} [virtualStyle]
 */
const RunRow = memo(/** @param {RunRowProps} props */ function RunRow({ run, compressed, onToggle, containerRef, virtualStyle }) {
  return (
    <div
      id={`row-${run.id}`}
      ref={containerRef}
      className="tree-entry tree-entry-diff tree-run"
      style={{ ...buildTreeDepthStyle(run.depth), ...virtualStyle, ...run.group.colors }}
    >
      {run.depth ? (
        <div className="tree-guides" aria-hidden="true">
          <span
            className={`tree-guide-parent${compressed && run.endsLevel ? '' : ' tree-guide-parent-continue'}`}
            style={buildTreeGuideStyle(run.depth - 1)}
          />
          <span className="tree-guide-elbow" style={buildTreeGuideStyle(run.depth)} />
        </div>
      ) : null}
      <button type="button" className="tree-row tree-run-toggle" title={describeRun(run)} onClick={() => onToggle(run.id)}>
        <span className="tree-run-icon">
          <CompressIcon expand={compressed} />
        </span>
        <span className="tree-run-bar">
          <span className="diff-mark diff-mark-group" aria-hidden="true">
            {run.group.mark}
          </span>
          <span className="tree-run-text">
            {countRun(run)} <span className="tree-run-whose">only in {run.group.label}</span>
          </span>{' '}
          <span className="tree-run-action">{compressed ? 'Expand' : 'Compress'}</span>
        </span>
      </button>
    </div>
  );
});

export default RunRow;
