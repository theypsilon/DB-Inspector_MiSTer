import { findTreeRuns } from './treeRuns.js';

/** @import { ShownArchive, ShownNode } from './compare.js' */
/** @import { TreeRun, TreeRuns } from './treeRuns.js' */

// Flat row indexes for the filesystem and archive trees, plus the collapse/detail state helpers
// that operate on them. `rowsById` holds the entries. `listedById` finds any row of the list by its
// id: an entry, or, in compared databases, the bar over a run of them (`runs`, see treeRuns.js).
// `closedAtFirst` holds the rows the list starts with closed: none but in compared databases.

/**
 * What the rows of files, folders and archives have in common.
 * @typedef {object} EntryRowBase
 * @property {string} id
 * @property {string | null} parentId
 * @property {number} depth
 * @property {string[]} childIds
 * @property {boolean} isLastSibling
 * @property {number[]} ancestorContinuationDepths The depths whose guide goes on below the row.
 * @property {boolean} canCollapse
 */

/** @typedef {EntryRowBase & { type: 'node', node: ShownNode, archive?: undefined }} NodeRow */
/** @typedef {EntryRowBase & { type: 'archive', archive: ShownArchive, node?: undefined }} ArchiveRow */
/** @typedef {NodeRow | ArchiveRow} EntryRow */
/** @typedef {EntryRow | TreeRun} ListedRow */
/** Finds a row of the list by its id. @typedef {{ get: (rowId: string) => ListedRow | undefined }} RowLookup */

/** @typedef {{ rootIds: string[], rowsById: Map<string, EntryRow>, collapsibleIds: string[] }} EntryRows */
/** @typedef {EntryRows & { runs: TreeRuns | null, closedAtFirst: Set<string>, listedById: RowLookup }} RowIndex */

/** @typedef {{ withoutRuns?: boolean }} IndexOptions */

/**
 * @param {ShownNode[]} nodes
 * @param {IndexOptions} [options]
 * @returns {RowIndex}
 */
export function buildFlatNodeIndex(nodes, options) {
  const index = createRowIndex();

  nodes.forEach((node, nodeIndex) => {
    index.rootIds.push(addNodeRows(index, node, 0, [], nodeIndex, nodes.length, null));
  });

  return addRuns(index, options);
}

/**
 * @param {ShownArchive[]} archiveViews
 * @param {IndexOptions} [options]
 * @returns {RowIndex}
 */
export function buildFlatArchiveIndex(archiveViews, options) {
  const index = createRowIndex();

  archiveViews.forEach((archive, archiveIndex) => {
    /** @type {string[]} */
    const childIds = [];
    const isLastSibling = archiveIndex === archiveViews.length - 1;
    /** @type {ArchiveRow} */
    const row = {
      id: archive.nodeId,
      type: 'archive',
      archive,
      parentId: null,
      depth: 0,
      childIds,
      isLastSibling,
      ancestorContinuationDepths: [],
      canCollapse: true,
    };

    index.rowsById.set(row.id, row);
    index.rootIds.push(row.id);
    index.collapsibleIds.push(row.id);

    const nextAncestorContinuationDepths = isLastSibling ? [] : [0];

    archive.tree.children.forEach((child, childIndex) => {
      childIds.push(
        addNodeRows(
          index,
          child,
          1,
          nextAncestorContinuationDepths,
          childIndex,
          archive.tree.children.length,
          row.id,
        ),
      );
    });
  });

  return addRuns(index, options);
}

/** @returns {EntryRows} */
function createRowIndex() {
  return {
    rootIds: [],
    rowsById: new Map(),
    collapsibleIds: [],
  };
}

/**
 * @param {EntryRows} index
 * @param {IndexOptions} [options]
 * @returns {RowIndex}
 */
function addRuns(index, { withoutRuns = false } = {}) {
  /** @type {ReturnType<typeof findTreeRuns>} */
  const { runs, closedAtFirst } = withoutRuns ? { runs: null, closedAtFirst: new Set() } : findTreeRuns(index);
  return {
    ...index,
    runs,
    closedAtFirst,
    listedById: runs ? { get: (/** @type {string} */ rowId) => index.rowsById.get(rowId) ?? runs.byId.get(rowId) } : index.rowsById,
  };
}

/**
 * @param {EntryRows} index
 * @param {ShownNode} node
 * @param {number} depth
 * @param {number[]} ancestorContinuationDepths
 * @param {number} siblingIndex
 * @param {number} siblingCount
 * @param {string | null} parentId
 * @returns {string}
 */
function addNodeRows(index, node, depth, ancestorContinuationDepths, siblingIndex, siblingCount, parentId) {
  /** @type {string[]} */
  const childIds = [];
  const isLastSibling = siblingIndex === siblingCount - 1;
  /** @type {NodeRow} */
  const row = {
    id: node.id,
    type: 'node',
    node,
    parentId,
    depth,
    childIds,
    isLastSibling,
    ancestorContinuationDepths,
    canCollapse: node.kind === 'file' || (Array.isArray(node.children) && node.children.length > 0),
  };

  index.rowsById.set(row.id, row);
  if (row.canCollapse) {
    index.collapsibleIds.push(row.id);
  }

  if (Array.isArray(node.children) && node.children.length) {
    const nextAncestorContinuationDepths = isLastSibling
      ? ancestorContinuationDepths
      : ancestorContinuationDepths.concat(depth);

    node.children.forEach((child, childIndex) => {
      childIds.push(
        addNodeRows(
          index,
          child,
          depth + 1,
          nextAncestorContinuationDepths,
          childIndex,
          /** @type {ShownNode[]} */ (node.children).length,
          row.id,
        ),
      );
    });
  }

  return row.id;
}

/** @param {EntryRow} row */
export function getRowBadge(row) {
  if (row.type === 'archive') {
    return { badge: 'ZIP', badgeClassName: 'node-badge archive-badge' };
  }

  if (row.node.kind === 'collision') {
    return { badge: row.node.badge, badgeClassName: 'node-badge collision-badge' };
  }

  return {
    badge: row.node.badge,
    badgeClassName: `node-badge ${row.node.kind === 'file' ? 'file-badge' : 'folder-badge'}`,
  };
}

/**
 * The ids of a row's ancestors, nearest first.
 * @param {EntryRows['rowsById']} rowsById
 * @param {string} rowId
 */
export function findAncestorIds(rowsById, rowId) {
  /** @type {string[]} */
  const ancestorIds = [];
  let parentId = rowsById.get(rowId)?.parentId;
  while (parentId) {
    ancestorIds.push(parentId);
    parentId = rowsById.get(parentId)?.parentId;
  }

  return ancestorIds;
}

/**
 * The rows to open to show a row: its ancestors, and the runs that it or they are in.
 * @param {Pick<RowIndex, 'rowsById' | 'runs'>} index
 * @param {string} rowId
 */
export function findRowsHiding({ rowsById, runs }, rowId) {
  const ancestorIds = findAncestorIds(rowsById, rowId);
  const runIds = runs ? [rowId, ...ancestorIds].flatMap((id) => runs.byEntry.get(id)?.id ?? []) : [];
  return [...ancestorIds, ...runIds];
}

/**
 * The rows "Close all" collapses: folders and archives with entries (files have nothing to hide).
 * @param {EntryRows} index
 */
export function findCollapsibleRowIds(index) {
  return index.collapsibleIds.filter((id) => {
    const row = index.rowsById.get(id);
    return row && row.type === 'node' ? row.node.kind !== 'file' : /** @type {number} */ (row?.childIds?.length) > 0;
  });
}

/**
 * The rows the list shows, in order: the entries with nothing closed above them and, before the first
 * entry of each run, its bar, which stands for all of them while it is among the collapsed ones.
 * @param {string[]} rootIds
 * @param {EntryRows['rowsById']} rowsById
 * @param {Set<string>} collapsedIds
 * @param {TreeRuns | null} [runs]
 */
export function collectVisibleRowIds(rootIds, rowsById, collapsedIds, runs = null) {
  /** @type {string[]} */
  const visibleRowIds = [];

  /** @param {string} rowId */
  function visit(rowId) {
    const row = rowsById.get(rowId);
    if (!row) {
      return;
    }

    const run = runs?.byEntry.get(rowId);
    if (run?.entryIds[0] === rowId) {
      visibleRowIds.push(run.id);
    }
    if (run && collapsedIds.has(run.id)) {
      return;
    }

    visibleRowIds.push(rowId);
    if (row.childIds.length && !collapsedIds.has(row.id)) {
      for (const childId of row.childIds) {
        visit(childId);
      }
    }
  }

  for (const rowId of rootIds) {
    visit(rowId);
  }

  return visibleRowIds;
}

/**
 * @template T
 * @param {Set<T>} currentSet
 * @param {T} value
 */
export function toggleSetMembership(currentSet, value) {
  const next = new Set(currentSet);
  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }

  return next;
}

/**
 * @template T
 * @param {Set<T>} currentSet
 * @param {T} value
 * @param {boolean} shouldHave
 */
export function setSetMembership(currentSet, value, shouldHave) {
  const hasValue = currentSet.has(value);
  if (hasValue === shouldHave) {
    return currentSet;
  }

  const next = new Set(currentSet);
  if (shouldHave) {
    next.add(value);
  } else {
    next.delete(value);
  }

  return next;
}

/**
 * @param {Map<string, boolean>} currentMap
 * @param {string} rowId
 * @param {boolean} defaultDetailed
 */
export function toggleDetailOverride(currentMap, rowId, defaultDetailed) {
  const currentVisible = currentMap.get(rowId) ?? defaultDetailed;
  const nextVisible = !currentVisible;
  const next = new Map(currentMap);

  if (nextVisible === defaultDetailed) {
    next.delete(rowId);
  } else {
    next.set(rowId, nextVisible);
  }

  return next;
}

/**
 * @param {Map<string, boolean>} currentMap
 * @param {string} rowId
 * @param {boolean} nextVisible
 * @param {boolean} defaultDetailed
 */
export function setDetailVisibilityOverride(currentMap, rowId, nextVisible, defaultDetailed) {
  const currentVisible = currentMap.get(rowId) ?? defaultDetailed;
  if (currentVisible === nextVisible) {
    return currentMap;
  }

  const next = new Map(currentMap);
  if (nextVisible === defaultDetailed) {
    next.delete(rowId);
  } else {
    next.set(rowId, nextVisible);
  }

  return next;
}
