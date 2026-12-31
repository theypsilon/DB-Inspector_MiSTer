import { CHANGED_MARK } from '../../lib/compare.js';

/** @import { SideGroup } from '../../lib/compare.js' */

/**
 * Which of the compared databases have something, as a diff marks its lines: theirs in their color (−
 * and + for two, letters for more), or ≠ for what they all have but not alike (`changed`). Without
 * either, the same room left empty, so what follows lines up with the marked ones.
 * @param {{ group?: SideGroup | null, changed?: boolean }} props
 */
function DiffMark({ group = null, changed = false }) {
  if (!group && !changed) {
    return <span className="diff-mark" aria-hidden="true" />;
  }

  const meaning = group ? `Only in ${group.label}` : 'Different';
  return (
    <span
      className={group ? 'diff-mark diff-mark-group' : 'diff-mark diff-mark-changed'}
      style={group?.colors}
      role="img"
      aria-label={meaning}
      title={meaning}
    >
      {group ? group.mark : CHANGED_MARK}
    </span>
  );
}

export default DiffMark;
