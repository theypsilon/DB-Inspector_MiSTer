import DiffMark from './DiffMark.jsx';
import FieldValue from './FieldValue.jsx';
import { markChangedParts } from '../../lib/compare.js';

/** @import { DifferingField } from '../../lib/compare.js' */

/**
 * The versions of a field that is not the same in every compared database, a line each, as a diff
 * shows a changed line: the databases' mark, then the value on their color, with the part that
 * changed standing out. A minor difference, which does not make its entry differ, has no colors.
 * @param {{ field: DifferingField }} props
 */
function DiffVersions({ field }) {
  return (
    <ul className={field.minor ? 'diff-versions diff-versions-minor' : 'diff-versions'}>
      {markChangedParts(field.versions).map(({ group, field: version, parts }) => (
        <li key={group.key} className="diff-version" style={field.minor ? undefined : group.colors}>
          <DiffMark group={group} />
          <div className="diff-version-value">
            <FieldValue
              field={version}
              text={
                parts ? (
                  <>
                    {parts.start}
                    {parts.changed ? <span className="diff-changed-part">{parts.changed}</span> : null}
                    {parts.end}
                  </>
                ) : undefined
              }
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export default DiffVersions;
