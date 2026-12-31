import HighlightCard from './ui/HighlightCard.jsx';
import MetadataCard from './ui/MetadataCard.jsx';
import DetailedToggle from './ui/DetailedToggle.jsx';
import SectionAnchor from './ui/SectionAnchor.jsx';
import GitHubRepoLink from './ui/GitHubRepoLink.jsx';
import { breakableId } from './ui/breakableId.jsx';
import useMediaQuery from '../hooks/useMediaQuery.js';
import { NARROW_SCREEN_QUERY, linuxFields, linuxFileFields, readThroughFields } from '../lib/utils.js';

/** @import { Inspection } from '../lib/database.js' */

/**
 * The loaded database: its identity, source, counts, Linux and options, with the Detailed toggle, the
 * Install button, Compare with…, which goes to Compare to choose what to compare it with, and Clear,
 * which goes back to the start page.
 * @param {{
 *   inspection: Inspection,
 *   detailed: boolean,
 *   onDetailedChange: (detailed: boolean) => void,
 *   onInstall: () => void,
 *   onCompare: () => void,
 *   onClear: () => void,
 * }} props
 */
function DatabaseOverview({ inspection, detailed, onDetailedChange, onInstall, onCompare, onClear }) {
  // On a narrow screen the title has the line to itself, and a long db_id breaks after its _ and /, and so
  // does its repository. Beside the cards and the buttons they have no such breaks: those are what makes room.
  const narrow = useMediaQuery(NARROW_SCREEN_QUERY);
  const { dbId, linux } = inspection.overview;

  return (
    <section id="section-database" className="panel overview-panel">
      <div className="overview-header">
        <div className="overview-title">
          <p className="section-label">Database</p>
          <h2>
            <SectionAnchor anchor="database" />
            {narrow ? breakableId(dbId) : dbId}
          </h2>
          <GitHubRepoLink source={inspection.source} dbId={dbId} breakable={narrow} />
        </div>
        <div className="overview-side">
          <div className="highlight-row">
            <HighlightCard
              label="Version"
              value={`v${inspection.overview.version}`}
              accent="version"
            />
            <HighlightCard
              label="Timestamp"
              value={inspection.overview.timestampLabel}
              subvalue={`Epoch ${inspection.overview.timestamp}`}
              accent="timestamp"
            />
          </div>
          <div className="overview-controls">
            <DetailedToggle
              detailed={detailed}
              onDetailedChange={onDetailedChange}
            />
            {inspection.source.sourceKind === 'url' && inspection.source.requestedUrl ? (
              <button
                type="button"
                className="install-button"
                onClick={onInstall}
              >
                Install
              </button>
            ) : null}
            <button type="button" className="secondary-button" onClick={onCompare}>
              Compare with…
            </button>
            <button type="button" className="secondary-button" onClick={onClear}>
              Clear database
            </button>
          </div>
        </div>
      </div>

      <div className="overview-grid">
        <MetadataCard
          title="Source"
          fields={[
            { label: 'Loaded from', value: inspection.source.sourceLabel, kind: 'url' },
            ...readThroughFields(inspection.source),
            {
              label: 'Container',
              value:
                inspection.source.containerType === 'zip'
                  ? `ZIP file (${inspection.source.extractedEntry})`
                  : 'JSON file',
            },
          ]}
        />
        <MetadataCard
          title="Counts"
          fields={[
            { label: 'Files', value: inspection.overview.counts.files.toLocaleString() },
            { label: 'Folders', value: inspection.overview.counts.folders.toLocaleString() },
            {
              label: 'Archives',
              value: inspection.overview.counts.archives.toLocaleString(),
            },
            ...linuxFields(linux),
          ]}
        />
        {detailed ? (
          <MetadataCard
            title="Options"
            fields={[
              {
                label: 'base_files_url',
                value: inspection.overview.baseFilesUrl || 'None',
                kind: 'url',
              },
              {
                label: 'Default filter',
                value: inspection.overview.defaultFilter || 'None',
              },
              {
                label: 'Imported db_files',
                value: inspection.overview.importedDatabases.length
                  ? /** @type {string[]} */ (inspection.overview.importedDatabases)
                  : ['None'],
              },
            ]}
          />
        ) : null}
        {detailed && linux ? <MetadataCard title="Linux" fields={linuxFileFields(linux)} /> : null}
      </div>
    </section>
  );
}

export default DatabaseOverview;
