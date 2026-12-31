import { useMemo } from 'react';
import DetailedToggle from './ui/DetailedToggle.jsx';
import DiffMark from './ui/DiffMark.jsx';
import GitHubRepoLink from './ui/GitHubRepoLink.jsx';
import MetadataList from './ui/MetadataList.jsx';
import RemoveIcon from './ui/RemoveIcon.jsx';
import SectionAnchor from './ui/SectionAnchor.jsx';
import ToggleChoice from './ui/ToggleChoice.jsx';
import { compareOverviews, describeEqualContent } from '../lib/compare.js';
import { breakableId } from './ui/breakableId.jsx';

/** @import { SessionDatabase } from '../lib/combinedFilters.js' */
/** @import { CompareMode, Comparison, SideGroup } from '../lib/compare.js' */

/** @type {(keyof Comparison['summary'])[]} */
const COUNTED = ['files', 'folders', 'archives'];

/**
 * What the summary counts, a row each: the entries only some databases have, those they all have but
 * not alike, and the same ones. Each database has its row, even with nothing of its own.
 * @param {Comparison} comparison
 * @returns {{ key: string, label: string, group?: SideGroup, changed?: boolean, counts: number[] }[]}
 */
function summaryRows({ sides, summary }) {
  const everyOne = sides.length === 2 ? 'both' : 'all';
  const tallies = COUNTED.map((kind) => summary[kind]);
  const groups = new Map(sides.map(/** @returns {[string, SideGroup]} */ ({ group }) => [group.key, group]));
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
 * What the page can show of so many compared databases.
 * @param {number} count
 * @returns {{ value: CompareMode, label: string, hint: string }[]}
 */
function showOptions(count) {
  const [several, all] = count === 2 ? ['both databases', 'both databases'] : ['several databases', 'all the databases'];
  return [
    { value: 'differences', label: 'Differences', hint: 'Only what differs' },
    { value: 'modified', label: 'Modified', hint: `Only what ${several} have, but different` },
    { value: 'same', label: 'Same', hint: `Only what is the same in ${all}` },
    { value: 'all', label: 'All', hint: 'Everything, the same or not' },
  ];
}

/** What the page can show of what is modified. @type {{ value: CompareMode, label: string, hint: string }[]} */
const MODIFIED_OPTIONS = [
  { value: 'modified', label: 'Everything', hint: 'Files, folders and archives' },
  { value: 'modified-files', label: 'Files', hint: 'Only files, in the folders and archives that hold them' },
  { value: 'modified-folders', label: 'Folders', hint: 'Only folders, in the folders and archives that hold them' },
];

/**
 * The compared databases: a card for each, in its color, with what is not the same in the others
 * marked as in the trees; then how many files, folders and archives differ (when none does, whether
 * anything else does), and which of them the page shows.
 * @param {{
 *   databases: SessionDatabase[],
 *   comparison: Comparison,
 *   detailed: boolean,
 *   onDetailedChange: (detailed: boolean) => void,
 *   show: CompareMode,
 *   onShowChange: (show: CompareMode) => void,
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
  show,
  onShowChange,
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
  const showsModified = MODIFIED_OPTIONS.some(({ value }) => value === show);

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
                  <GitHubRepoLink source={source} dbId={overview.dbId} breakable />
                </div>
                <button
                  type="button"
                  className="comparison-remove"
                  aria-label={`Remove ${name}`}
                  title="Remove"
                  onClick={() => onRemove(index)}
                >
                  <RemoveIcon />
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
        {/* On phones its rows are laid out as grids, which some browsers no longer take for a table's
            without their roles. */}
        <table className="comparison-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <td role="cell" />
              <th scope="col" role="columnheader">Files</th>
              <th scope="col" role="columnheader">Folders</th>
              <th scope="col" role="columnheader">Archives</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {summaryRows(comparison).map(({ key, label, group, changed, counts }) => (
              <tr key={key} role="row" className={group ? 'comparison-row-group' : undefined} style={group?.colors}>
                <th scope="row" role="rowheader">
                  <span className="comparison-row-label">
                    <DiffMark group={group} changed={changed} />
                    <span>{label}</span>
                  </span>
                </th>
                {counts.map((count, position) => (
                  <td key={COUNTED[position]} role="cell" className={count ? undefined : 'comparison-none'}>
                    {count.toLocaleString()}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="comparison-show">
          <ToggleChoice
            label="Show"
            options={showOptions(databases.length)}
            value={showsModified ? 'modified' : show}
            onChange={onShowChange}
          />
          {showsModified ? <ToggleChoice label="Modified" options={MODIFIED_OPTIONS} value={show} onChange={onShowChange} /> : null}
        </div>
      </div>
    </section>
  );
}

export default ComparisonOverview;
