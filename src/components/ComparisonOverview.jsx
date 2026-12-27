import { useMemo } from 'react';
import DetailedToggle from './ui/DetailedToggle.jsx';
import DiffMark from './ui/DiffMark.jsx';
import GitHubRepoLink from './ui/GitHubRepoLink.jsx';
import MetadataList from './ui/MetadataList.jsx';
import SectionAnchor from './ui/SectionAnchor.jsx';
import ToggleButton from './ui/ToggleButton.jsx';
import { compareOverviews, describeEqualContent } from '../lib/compare.js';
import { breakableId } from './ui/breakableId.jsx';

const COUNTED = ['files', 'folders', 'archives'];

/**
 * What the summary counts, a row each: the entries only some databases have, those they all have but
 * not alike, and the same ones. Each database has its row, even with nothing of its own.
 * @param {any} comparison
 * @returns {{ key: string, label: string, group?: import('../lib/compare.js').SideGroup, changed?: boolean, counts: number[] }[]}
 */
function summaryRows({ sides, summary }) {
  const everyOne = sides.length === 2 ? 'both' : 'all';
  const tallies = COUNTED.map((kind) => summary[kind]);
  const groups = new Map(sides.map(({ group }) => [group.key, group]));
  for (const { partial } of tallies) {
    for (const { group } of partial) {
      groups.set(group.key, group);
    }
  }

  return [
    ...[...groups.values()]
      .sort((left, right) => left.sides.length - right.sides.length || left.key.localeCompare(right.key))
      .map((group) => ({
        key: group.key,
        label: `Only in ${group.label}`,
        group,
        counts: tallies.map(({ partial }) => partial.find((part) => part.group === group)?.count ?? 0),
      })),
    { key: 'changed', label: `In ${everyOne}, but different`, changed: true, counts: tallies.map(({ changed }) => changed) },
    { key: 'same', label: `The same in ${everyOne}`, counts: tallies.map(({ same }) => same) },
  ];
}

/**
 * The compared databases: a card for each, in its color, with what is not the same in the others
 * marked as in the trees; then how many files, folders and archives differ (when none does, whether
 * anything else does), and whether the page shows only those.
 * @param {{
 *   databases: { inspection: any }[],
 *   comparison: any,
 *   detailed: boolean,
 *   onDetailedChange: (detailed: boolean) => void,
 *   onlyDifferences: boolean,
 *   onOnlyDifferencesChange: (only: boolean) => void,
 *   onAdd?: () => void,
 *   onSwap?: () => void,
 *   onCombine?: () => void,
 *   onRemove: (index: number) => void,
 *   onClear: () => void,
 * }} props `onAdd`, `onSwap` and `onCombine` only when there is room for another database, two of
 *   them, or db_ids that can be combined
 */
function ComparisonOverview({
  databases,
  comparison,
  detailed,
  onDetailedChange,
  onlyDifferences,
  onOnlyDifferencesChange,
  onAdd,
  onSwap,
  onCombine,
  onRemove,
  onClear,
}) {
  const cards = useMemo(
    () => compareOverviews(databases.map(({ inspection }) => inspection), { detailed }),
    [databases, detailed],
  );
  const equalContent = describeEqualContent(comparison, cards);

  return (
    <section id="section-database" className="panel overview-panel comparison-overview">
      <div className="overview-header">
        <div>
          <p className="section-label">Comparison</p>
          <h2>
            <SectionAnchor anchor="database" />
            {databases.length} compared databases
          </h2>
        </div>
        <div className="overview-side">
          <div className="overview-controls">
            <DetailedToggle detailed={detailed} onDetailedChange={onDetailedChange} />
            {onAdd ? (
              <button type="button" className="secondary-button" onClick={onAdd}>
                Add database
              </button>
            ) : null}
            {onSwap ? (
              <button type="button" className="secondary-button" onClick={onSwap}>
                Swap
              </button>
            ) : null}
            {onCombine ? (
              <button type="button" className="secondary-button" onClick={onCombine}>
                Combine
              </button>
            ) : null}
            <button type="button" className="secondary-button" onClick={onClear}>
              Clear databases
            </button>
          </div>
        </div>
      </div>

      <div className="comparison-grid">
        {comparison.sides.map(({ index, name, group }) => {
          const { source, overview } = databases[index].inspection;
          return (
            <article key={index} className="metadata-card comparison-card" style={group.colors}>
              <div className="comparison-card-heading">
                <DiffMark group={group} />
                <div className="comparison-card-name">
                  <h3 className="db-chip">{breakableId(name)}</h3>
                  <GitHubRepoLink source={source} dbId={overview.dbId} />
                </div>
                <button
                  type="button"
                  className="comparison-remove"
                  aria-label={`Remove ${name}`}
                  title="Remove"
                  onClick={() => onRemove(index)}
                >
                  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
              <MetadataList
                fields={cards[index].map((field) =>
                  field.differs ? { label: field.label, minor: false, versions: [{ group, field }] } : field,
                )}
              />
            </article>
          );
        })}
      </div>

      {equalContent ? <p className="comparison-verdict">{equalContent}</p> : null}

      <div className="comparison-summary">
        <table className="comparison-table">
          <thead>
            <tr>
              <td />
              <th scope="col">Files</th>
              <th scope="col">Folders</th>
              <th scope="col">Archives</th>
            </tr>
          </thead>
          <tbody>
            {summaryRows(comparison).map(({ key, label, group, changed, counts }) => (
              <tr key={key} className={group ? 'comparison-row-group' : undefined} style={group?.colors}>
                <th scope="row">
                  <span className="comparison-row-label">
                    <DiffMark group={group} changed={changed} />
                    <span>{label}</span>
                  </span>
                </th>
                {counts.map((count, position) => (
                  <td key={COUNTED[position]} className={count ? undefined : 'comparison-none'}>
                    {count.toLocaleString()}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <ToggleButton label="Only differences" on={onlyDifferences} onChange={onOnlyDifferencesChange} />
      </div>
    </section>
  );
}

export default ComparisonOverview;
