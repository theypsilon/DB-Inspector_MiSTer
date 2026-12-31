import { CHANGED_MARK, describeTally } from '../../lib/compare.js';

/** @import { DifferenceTally } from '../../lib/compare.js' */

// "−3", or "AB 3" when the mark is made of letters.
/** @param {string} mark @param {number} count */
function markedCount(mark, count) {
  return `${mark}${/[A-Z]$/.test(mark) ? ' ' : ''}${count.toLocaleString()}`;
}

/**
 * What differs inside a compared folder or archive, counted as a diff counts its lines: "−3 +12 ≠4".
 * @param {{ tally: DifferenceTally }} props
 */
function DiffTally({ tally }) {
  const meaning = describeTally(tally);
  if (!meaning) {
    return null;
  }

  return (
    <span className="diff-tally" role="img" aria-label={`Inside: ${meaning}`} title={`Inside: ${meaning}`}>
      {tally.partial.map(({ group, count }) => (
        <span key={group.key} className="diff-count" style={group.colors}>
          {markedCount(group.mark, count)}
        </span>
      ))}
      {tally.changed ? (
        <span className="diff-count diff-count-changed">
          {markedCount(CHANGED_MARK, tally.changed)}
        </span>
      ) : null}
    </span>
  );
}

export default DiffTally;
