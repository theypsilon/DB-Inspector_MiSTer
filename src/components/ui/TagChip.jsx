import { updateTooltipPlacement } from '../../lib/utils.js';
import { compactTagName, tagMark } from '../../lib/tagFit.js';

/** @import { EntryTag } from '../../lib/database.js' */

// A tag. Its tooltip names its number in the tag dictionary; a `compact` chip shows only the
// tag's first name, and its tooltip all of them. A tag that only some of the compared databases give
// the entry has their mark and color, and its tooltip names them.
/** @param {{ tag: EntryTag, compact?: boolean }} props */
function TagChip({ tag, compact = false }) {
  const names = tag.names ?? [tag.label];
  const aliases = compact && names.length > 1 ? `: ${names.join(' / ')}` : '';
  const tooltip = [tag.group ? `Only in ${tag.group.label}` : '', tag.rawLabel ? `Tag ${tag.rawLabel}${aliases}` : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <span
      className={['tag-chip', tooltip ? 'has-tooltip' : '', tag.group ? 'tag-chip-diff' : ''].filter(Boolean).join(' ')}
      style={tag.group?.colors}
      onMouseEnter={tooltip ? (e) => updateTooltipPlacement(e.currentTarget) : undefined}
    >
      {`${tagMark(tag)}${compact ? compactTagName(tag) : tag.label}`}
      {tooltip ? <span className="chip-tooltip">{tooltip}</span> : null}
    </span>
  );
}

export default TagChip;
