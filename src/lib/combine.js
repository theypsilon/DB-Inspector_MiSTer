import { buildTreeFromRecords } from './database.js';
import { nameLinux } from './utils.js';

/** @import { ArchiveView, EntryCounts, EntryRecord, FileRecord, FilteredInspection, Inspection, Issue, SizedRecord, StoredFiles, Tree, TreeNode } from './database.js' */
/** @import { AppliedFilter } from './combinedFilters.js' */
/** @import { Linux } from './utils.js' */

/**
 * A database to combine: its inspection after its own filter, and which filter that is.
 * @typedef {AppliedFilter & { view: FilteredInspection }} CombinedDatabase
 */

/**
 * A file that a database installs.
 * @typedef {{ dbId: string, origin: 'files' | 'archive', archiveId: string | null, record: FileRecord }} FileVersion
 */
/**
 * A folder that a database needs where others install a file.
 * @typedef {{ dbId: string, origin: 'folder', archiveId: null, record: null }} FolderVersion
 */

/**
 * A path that more than one database claims.
 * @typedef {object} Collision
 * @property {string} key The path, in lowercase.
 * @property {string} path
 * @property {boolean} identical Whether every database installs the same file there.
 * @property {string[]} dbIds
 * @property {(FileVersion | FolderVersion)[]} versions
 */

/**
 * Several databases as one view.
 * @typedef {object} CombinedView
 * @property {CombinedDatabase[]} databases
 * @property {EntryRecord[]} filesystemRecords
 * @property {Tree} filesystemTree
 * @property {ArchiveView[]} archiveViews
 * @property {Collision[]} collisions
 * @property {Issue[]} issues
 * @property {EntryCounts} resultCounts
 * @property {boolean} isFiltering
 * @property {StoredFiles} storageView
 */

/**
 * Combines the filtered views of several databases into one view. Their files, folders and
 * archives are shown side by side, except for collisions: paths that more than one database would
 * install, compared ignoring letter case, including archive summary files and files that another
 * database needs as a folder. Collided files are listed on their own, with every version, instead
 * of in the other sections.
 *
 * `entries` is [{ dbId, view }] in load order, where `view` is the database's inspection after its
 * own filter (see applyInspectionFilter).
 * @param {CombinedDatabase[]} entries
 * @returns {CombinedView}
 */
export function combineDatabaseViews(entries) {
  /** @type {Map<string, FileVersion[]>} */
  const fileVersionsByKey = new Map();
  /** @type {Map<string, Set<string>>} */
  const folderKeysByDbId = new Map();

  for (const { dbId, view } of entries) {
    /** @type {Set<string>} */
    const folderKeys = new Set();
    /**
     * @param {FileRecord} record
     * @param {FileVersion['origin']} origin
     * @param {ArchiveView | null} [archive]
     */
    const addFile = (record, origin, archive = null) => {
      const key = pathKey(record.path);
      const versions = fileVersionsByKey.get(key) ?? [];
      versions.push({ dbId, origin, archiveId: archive?.id ?? null, record });
      fileVersionsByKey.set(key, versions);
      for (const parentKey of parentKeys(key)) {
        folderKeys.add(parentKey);
      }
    };

    for (const record of view.filesystemRecords) {
      if (record.kind === 'file') {
        addFile(record, 'files');
      } else {
        folderKeys.add(pathKey(record.path));
      }
    }

    for (const archive of view.archiveViews) {
      for (const record of archive.summaryRecords ?? []) {
        if (record.kind === 'file') {
          addFile(record, 'archive', archive);
        } else {
          folderKeys.add(pathKey(record.path));
        }
      }
    }

    folderKeysByDbId.set(dbId, folderKeys);
  }

  /** @type {Collision[]} */
  const collisions = [];
  /** @type {Set<EntryRecord>} */
  const collidedRecords = new Set();
  for (const [key, fileVersions] of fileVersionsByKey) {
    const fileDbIds = new Set(fileVersions.map((version) => version.dbId));
    const folderVersions = entries
      .filter(({ dbId }) => !fileDbIds.has(dbId) && /** @type {Set<string>} */ (folderKeysByDbId.get(dbId)).has(key))
      .map(/** @returns {FolderVersion} */ ({ dbId }) => ({ dbId, origin: 'folder', archiveId: null, record: null }));
    if (fileDbIds.size < 2 && !folderVersions.length) {
      continue;
    }

    for (const version of fileVersions) {
      collidedRecords.add(version.record);
    }

    collisions.push({
      key,
      path: trimTrailingSlash(fileVersions[0].record.path),
      identical: !folderVersions.length && areIdenticalFiles(fileVersions),
      dbIds: entries.map(({ dbId }) => dbId).filter((dbId) => fileDbIds.has(dbId) || folderVersions.some((version) => version.dbId === dbId)),
      versions: [...fileVersions, ...folderVersions].sort(
        (left, right) => dbOrder(entries, left.dbId) - dbOrder(entries, right.dbId),
      ),
    });
  }
  collisions.sort((left, right) => left.path.localeCompare(right.path));

  const filesystemRecords = entries.flatMap(({ dbId, view }) =>
    view.filesystemRecords
      .filter((record) => !collidedRecords.has(record))
      .map((record) => ({ ...record, dbId })),
  );

  const archiveViews = entries.flatMap(({ dbId, view }) =>
    view.archiveViews.map((archive) => {
      const nodeId = `archive[${dbId}]:${archive.id}`;
      const summaryRecords = (archive.summaryRecords ?? [])
        .filter((record) => !collidedRecords.has(record))
        .map((record) => ({ ...record, id: scopeArchiveRecordId(record.id, archive.id, dbId), dbId }));
      return {
        ...archive,
        dbId,
        nodeId,
        summaryRecords,
        tree: buildTreeFromRecords([...summaryRecords], nodeId),
      };
    }),
  );

  const issues = [
    ...(collisions.length ? [buildCollisionIssue(collisions)] : []),
    ...buildLinuxIssues(entries),
    ...entries.flatMap(({ dbId, view }) =>
      view.issues.map((issue) => ({ ...issue, id: `${dbId}:${issue.id}`, dbId })),
    ),
  ];

  return {
    databases: entries,
    filesystemRecords,
    filesystemTree: buildTreeFromRecords([...filesystemRecords], 'database', { caseInsensitive: true }),
    archiveViews,
    collisions,
    issues,
    resultCounts: countCombinedRecords(filesystemRecords, archiveViews, collisions),
    isFiltering: entries.some(({ view }) => view.activeFilter?.isFiltering),
    // Every installed path counts once for the size estimate: collided paths at their largest version.
    storageView: {
      filesystemRecords: [...filesystemRecords, ...collisions.map(buildCollisionSizeRecord)],
      archiveViews,
    },
  };
}

/**
 * How many files combined databases' views hold, as combineDatabaseViews counts them
 * (`resultCounts.files`): each file once, and each collided path once, without building the
 * combined view. A path is collided when more than one database has a file there, or another
 * database needs a folder there; which databases need a folder at a path is looked up once, rather
 * than in every database for every file.
 * @param {{ dbId: string, view: Pick<Inspection, 'filesystemRecords' | 'archiveViews'> }[]} entries
 */
export function countCombinedFiles(entries) {
  /** @type {Map<string, { versions: number, dbIds: Set<string> }>} */
  const files = new Map();
  /** @type {Map<string, Set<string>>} */
  const folderDbIds = new Map();
  /**
   * @param {string} key
   * @param {string} dbId
   */
  const addFolder = (key, dbId) => {
    const owners = folderDbIds.get(key);
    if (owners) {
      owners.add(dbId);
    } else {
      folderDbIds.set(key, new Set([dbId]));
    }
  };

  for (const { dbId, view } of entries) {
    /** @param {EntryRecord} record */
    const addRecord = (record) => {
      const key = pathKey(record.path);
      if (record.kind !== 'file') {
        addFolder(key, dbId);
        return;
      }

      const file = files.get(key);
      if (file) {
        file.versions += 1;
        file.dbIds.add(dbId);
      } else {
        files.set(key, { versions: 1, dbIds: new Set([dbId]) });
      }
      for (const parentKey of parentKeys(key)) {
        addFolder(parentKey, dbId);
      }
    };

    view.filesystemRecords.forEach(addRecord);
    for (const archive of view.archiveViews) {
      (archive.summaryRecords ?? []).forEach(addRecord);
    }
  }

  let count = 0;
  for (const [key, { versions, dbIds }] of files) {
    const needsFolder = [...(folderDbIds.get(key) ?? [])].some((dbId) => !dbIds.has(dbId));
    count += dbIds.size > 1 || needsFolder ? 1 : versions;
  }
  return count;
}

/** @param {string} path */
function pathKey(path) {
  return trimTrailingSlash(String(path)).toLowerCase();
}

/** @param {string} key */
function parentKeys(key) {
  const segments = key.split('/');
  return segments.slice(1).map((_, index) => segments.slice(0, index + 1).join('/'));
}

/** @param {string} path */
function trimTrailingSlash(path) {
  return path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * @param {CombinedDatabase[]} entries
 * @param {string} dbId
 */
function dbOrder(entries, dbId) {
  return entries.findIndex((entry) => entry.dbId === dbId);
}

/** @param {FileVersion[]} fileVersions */
function areIdenticalFiles(fileVersions) {
  const [first] = fileVersions;
  return fileVersions.every(
    ({ record }) =>
      record.hash &&
      Number.isFinite(record.sizeBytes) &&
      record.hash.toLowerCase() === first.record.hash?.toLowerCase() &&
      record.sizeBytes === first.record.sizeBytes,
  );
}

/**
 * Archive summary record ids start with `archive:<archiveId>:`; combined views scope them by
 * database, as `archive[<dbId>]:<archiveId>:`, since archive ids are only unique per database.
 * @param {string} recordId
 * @param {string} archiveId
 * @param {string} dbId
 */
function scopeArchiveRecordId(recordId, archiveId, dbId) {
  const prefix = `archive:${archiveId}:`;
  return recordId.startsWith(prefix)
    ? `archive[${dbId}]:${archiveId}:${recordId.slice(prefix.length)}`
    : `archive[${dbId}]:${recordId}`;
}

/**
 * @param {Collision[]} collisions
 * @returns {Issue}
 */
function buildCollisionIssue(collisions) {
  const dbIds = [...new Set(collisions.flatMap((collision) => collision.dbIds))];
  const identicalCount = collisions.filter((collision) => collision.identical).length;
  const pathCount = collisions.length === 1 ? '1 path is' : `${collisions.length} paths are`;
  const identical = identicalCount ? ` (${identicalCount} with identical copies)` : '';
  return {
    id: 'collisions',
    level: 'warning',
    context: 'collisions',
    message:
      `${pathCount} claimed by more than one database${identical}: ${dbIds.join(', ')}. ` +
      'They are listed under Path collisions instead of the other sections.',
  };
}

/**
 * Downloader updates Linux from a single database: of those that install one, the first in
 * downloader.ini. The version says which each installs, with its hash when another database has a
 * different one of that version.
 * @param {CombinedDatabase[]} entries
 * @returns {Issue[]}
 */
function buildLinuxIssues(entries) {
  const installing = entries
    .filter(({ view }) => view.overview.linux)
    .map(({ dbId, view }) => ({ dbId, linux: /** @type {Linux} */ (view.overview.linux) }));
  if (installing.length < 2) {
    return [];
  }

  /**
   * @param {Linux} left
   * @param {Linux} right
   */
  const isSame = (left, right) => nameLinux(left).toLowerCase() === nameLinux(right).toLowerCase();
  const names = installing.map(({ dbId, linux }) => {
    const needsHash = installing.some((other) => other.linux.version === linux.version && !isSame(other.linux, linux));
    return `${dbId} (${needsHash ? nameLinux(linux) : linux.version ?? 'no version'})`;
  });
  return [
    {
      id: 'linux',
      level: 'warning',
      context: 'linux',
      message:
        `${installing.length} databases install Linux: ${names.join(', ')}. ` +
        'Downloader installs only one, from the database that comes first in downloader.ini, and ignores the rest.',
    },
  ];
}

/**
 * @param {Collision} collision
 * @returns {SizedRecord}
 */
function buildCollisionSizeRecord(collision) {
  const sizes = collision.versions
    .map((version) => version.record?.sizeBytes)
    .filter(/** @returns {size is number} */ (size) => Number.isFinite(size));
  return {
    kind: 'file',
    path: collision.path,
    sizeBytes: sizes.length ? Math.max(...sizes) : null,
  };
}

/**
 * @param {EntryRecord[]} filesystemRecords
 * @param {ArchiveView[]} archiveViews
 * @param {Collision[]} collisions
 * @returns {EntryCounts}
 */
function countCombinedRecords(filesystemRecords, archiveViews, collisions) {
  const summaryRecords = archiveViews.flatMap((archive) => archive.summaryRecords);
  const folderKeys = new Set(
    [...filesystemRecords, ...summaryRecords]
      .filter((record) => record.kind === 'folder')
      .map((record) => pathKey(record.path)),
  );
  const fileCount = [...filesystemRecords, ...summaryRecords].filter((record) => record.kind === 'file').length;

  return {
    files: fileCount + collisions.length,
    folders: folderKeys.size,
    archives: archiveViews.length,
  };
}

/**
 * The collided paths as tree nodes: one per path, with a child per version (each database's file,
 * or the folder a database needs at that path).
 * @param {Collision[]} collisions
 * @returns {Tree}
 */
export function buildCollisionTree(collisions) {
  return {
    id: 'collision:root',
    children: collisions.map((collision) => ({
      id: `collision:${collision.key}`,
      kind: 'collision',
      name: leafName(collision.path),
      path: collision.path,
      badge: 'PATH',
      downloadUrl: null,
      primaryFields: [
        {
          label: collision.identical ? 'Identical copies' : 'Different versions',
          value: collision.dbIds.join(', '),
        },
      ],
      details: [
        { label: 'Destination', value: collision.path, kind: 'code' },
        { label: 'Claimed by', value: collision.dbIds.join(', ') },
      ],
      children: collision.versions.map((version, index) => buildCollisionVersionNode(collision, version, index)),
    })),
  };
}

/**
 * @param {Collision} collision
 * @param {Collision['versions'][number]} version
 * @param {number} index
 * @returns {TreeNode}
 */
function buildCollisionVersionNode(collision, version, index) {
  const id = `collision-version:${index}:${collision.key}`;
  if (version.origin === 'folder') {
    return {
      id,
      kind: 'folder',
      name: leafName(collision.path),
      path: `${collision.path}/`,
      badge: 'DIR',
      downloadUrl: null,
      dbId: version.dbId,
      primaryFields: [],
      details: [{ label: 'Claimed as', value: 'Folder, needed by other paths of this database' }],
      children: [],
    };
  }

  const { record } = version;
  return {
    id,
    kind: 'file',
    name: record.name,
    path: record.path,
    badge: record.badge,
    downloadUrl: record.downloadUrl,
    dbId: version.dbId,
    primaryFields: record.primaryFields,
    details: [
      {
        label: 'Claimed by',
        value: version.origin === 'archive' ? `Archive ${version.archiveId}` : 'Database files',
      },
      ...record.details,
    ],
  };
}

/** @param {string} path */
function leafName(path) {
  return /** @type {string} */ (path.split('/').pop());
}
