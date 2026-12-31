import CollapsibleSection from './ui/CollapsibleSection.jsx';
import DiffMark from './ui/DiffMark.jsx';
import EmptyState from './ui/EmptyState.jsx';

/** @import { Issue } from '../lib/database.js' */

/**
 * The issues of the loaded databases, each with its database when several are combined, or with the
 * mark of the compared ones that have it when not all of them do.
 * @param {{ issues: Issue[], emptyMessage?: string }} props
 */
function IssuesSection({
  issues,
  emptyMessage = 'No schema or path issues were detected by the browser-side inspector.',
}) {
  return (
    <CollapsibleSection
      label="Diagnostics"
      title="Issues and warnings"
      defaultOpen
      anchor="issues"
    >
      {issues.length ? (
        <ul className="issue-list">
          {issues.map((issue) => (
            <li key={issue.id} className={`issue issue-${issue.level}`}>
              {issue.group ? <DiffMark group={issue.group} /> : null}
              <span className="issue-level">{issue.level}</span>
              {issue.dbId ? <span className="db-chip">{issue.dbId}</span> : null}
              <div className="issue-text">
                <strong>{issue.context}</strong>
                <span>{issue.message}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState message={emptyMessage} />
      )}
    </CollapsibleSection>
  );
}

export default IssuesSection;
