import DiffVersions from './DiffVersions.jsx';
import FieldValue from './FieldValue.jsx';

/** @import { DifferingField } from '../../lib/compare.js' */
/** @import { TextField } from '../../lib/database.js' */

/**
 * Fields as a list of labels and values. A field that differs between compared databases shows each
 * version (see DifferingField in compare.js).
 * @param {{ fields: readonly (TextField | DifferingField)[] }} props
 */
function MetadataList({ fields }) {
  if (!fields.length) {
    return null;
  }

  return (
    <dl className="metadata-list">
      {fields.map((field, index) => (
        <div key={`${field.label}:${index}`} className="metadata-item">
          <dt>{field.label}</dt>
          <dd>{field.versions ? <DiffVersions field={field} /> : <FieldValue field={field} />}</dd>
        </div>
      ))}
    </dl>
  );
}

export default MetadataList;
