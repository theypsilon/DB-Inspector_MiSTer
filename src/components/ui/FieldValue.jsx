import TagChip from './TagChip.jsx';

/** @import { ReactNode } from 'react' */
/** @import { EntryTag, TagsField, TextField } from '../../lib/database.js' */

/**
 * A field's value: tags and lists as chips, URLs as links, paths and hashes as code. `text` shows in
 * place of the value's own text, for a value with a part that stands out.
 * @param {{ field: TextField | TagsField, text?: ReactNode }} props
 */
function FieldValue({ field, text }) {
  const value = field.value;

  if (field.kind === 'tags' && Array.isArray(value)) {
    return (
      <div className="tag-chip-list">
        {/** @type {EntryTag[]} */ (value).map((tag) => (
          <TagChip key={tag.id} tag={tag} />
        ))}
      </div>
    );
  }

  if (Array.isArray(value)) {
    return (
      <div className="chip-list">
        {/** @type {string[]} */ (value).map((item, index) => (
          <span key={`${item}:${index}`} className="mini-chip">
            {item}
          </span>
        ))}
      </div>
    );
  }

  if (field.kind === 'url' && typeof value === 'string' && value.startsWith('http')) {
    return (
      <a href={value} target="_blank" rel="noreferrer">
        {text ?? value}
      </a>
    );
  }

  if (field.kind === 'code') {
    return <code>{text ?? value}</code>;
  }

  return <span>{text ?? value}</span>;
}

export default FieldValue;
