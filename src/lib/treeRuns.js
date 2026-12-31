import { joinNames } from './compare.js';
import { lowerBound } from './treeLayout.js';

/** @import { SideGroup } from './compare.js' */
/** @import { EntryCounts } from './database.js' */
/** @import { EntryRow, RowIndex } from './treeIndex.js' */
/** @import { VirtualLayout } from './treeLayout.js' */

// Runs of compared entries: many in a row that only the same databases have, such as the folders one of
// them added. A bar in the list goes before each run and says what it holds; the run starts compressed into
// it, and the folders inside it closed, so that each level shows on its own.

// How many rows a run takes at least, with everything inside its entries. A folder that takes as many starts
// closed.
const RUN_MIN_ROWS = 4;

/** @type {[keyof EntryCounts, string][]} */
const COUNTED = [
  ['archives', 'archive'],
  ['folders', 'folder'],
  ['files', 'file'],
];

/**
 * A run, and the row of its bar in the list. Its entries are the rows after the bar, at the same depth.
 * @typedef {object} TreeRun
 * @property {string} id
 * @property {'run'} type
 * @property {string[]} entryIds
 * @property {SideGroup} group The databases that have its entries.
 * @property {EntryCounts} counts Of its entries and everything inside them.
 * @property {string | null} parentId
 * @property {number} depth
 * @property {string[]} childIds None: nothing is inside the bar.
 * @property {boolean} endsLevel Whether its last entry is the last of its folder.
 * @property {undefined} [node] Only an entry's row has one, or an archive.
 * @property {undefined} [archive]
 */

/** @typedef {{ byId: Map<string, TreeRun>, byEntry: Map<string, TreeRun> }} TreeRuns */

/**
 * The runs of a row index (see treeIndex.js): consecutive entries of a folder, two or more, that only the
 * same databases have, like everything inside them. An entry is in one run at most, the outermost.
 * With them, the rows the list starts with closed: the runs, the folders and archives inside them, at every
 * level, and any folder or archive that is alone but as long as a run, unless it has a run inside, whose bar
 * already stands for the rest.
 * @param {Pick<RowIndex, 'rootIds' | 'rowsById'>} index
 * @returns {{ runs: TreeRuns | null, closedAtFirst: Set<string> }} `runs`: null without any, as in databases
 *   that are not compared
 */
export function findTreeRuns({ rootIds, rowsById }) {
  /** @type {TreeRuns} */
  const runs = { byId: new Map(), byEntry: new Map() };
  /** @type {Set<string>} */
  const closedAtFirst = new Set();

  /**
   * @param {string[]} rowIds
   * @param {EntryCounts} [counts]
   */
  const countRows = (rowIds, counts = { archives: 0, folders: 0, files: 0 }) => {
    for (const rowId of rowIds) {
      const row = /** @type {EntryRow} */ (rowsById.get(rowId));
      counts[row.type === 'archive' ? 'archives' : row.node.kind === 'folder' ? 'folders' : 'files'] += 1;
      countRows(row.childIds, counts);
    }
    return counts;
  };

  /** @param {string[]} rowIds */
  const closeFolders = (rowIds) => {
    for (const rowId of rowIds) {
      const { childIds } = /** @type {EntryRow} */ (rowsById.get(rowId));
      if (childIds.length) {
        closedAtFirst.add(rowId);
        closeFolders(childIds);
      }
    }
  };

  /**
   * Returns whether any run is among these entries of a folder, or inside them.
   * @param {string[]} siblingIds
   * @returns {boolean}
   */
  const visit = (siblingIds) => {
    const groups = siblingIds.map((rowId) => findOnlyGroup(/** @type {EntryRow} */ (rowsById.get(rowId))));
    let anyRun = false;
    for (let start = 0, end; start < siblingIds.length; start = end) {
      end = start + 1;
      while (groups[start] && groups[end] === groups[start]) {
        end += 1;
      }

      const entryIds = siblingIds.slice(start, end);
      // None for entries without a group, which are never long.
      const counts = /** @type {EntryCounts} */ (groups[start] ? countRows(entryIds) : null);
      const isLong = Boolean(counts) && counts.archives + counts.folders + counts.files >= RUN_MIN_ROWS;
      if (!isLong || entryIds.length === 1) {
        const runInside = entryIds.map((rowId) => visit(/** @type {EntryRow} */ (rowsById.get(rowId)).childIds)).includes(true);
        if (isLong && !runInside) {
          closeFolders(entryIds);
        }
        anyRun ||= runInside;
        continue;
      }

      const { parentId, depth } = /** @type {EntryRow} */ (rowsById.get(entryIds[0]));
      const id = `run:${entryIds[0]}`;
      /** @type {TreeRun} */
      const run = {
        id,
        type: 'run',
        entryIds,
        group: /** @type {SideGroup} */ (groups[start]),
        counts,
        parentId,
        depth,
        childIds: [],
        endsLevel: end === siblingIds.length,
      };
      runs.byId.set(id, run);
      entryIds.forEach((rowId) => runs.byEntry.set(rowId, run));
      closedAtFirst.add(id);
      closeFolders(entryIds);
      anyRun = true;
    }
    return anyRun;
  };

  visit(rootIds);
  return { runs: runs.byId.size ? runs : null, closedAtFirst };
}

/**
 * The databases that have an entry and everything inside it, when others do not have any of it.
 * @param {EntryRow} row
 * @returns {SideGroup | null}
 */
function findOnlyGroup(row) {
  const comparison = (row.type === 'archive' ? row.archive : row.node).comparison;
  if (comparison?.status !== 'partial') {
    return null;
  }

  const { group, inside } = comparison;
  return !inside || inside.partial.every((part) => part.group === group) ? group : null;
}

/** What a run holds: "123 folders and 369 files". @param {Pick<TreeRun, 'counts'>} run */
export function countRun({ counts }) {
  return joinNames(
    COUNTED.filter(([kind]) => counts[kind]).map(([kind, noun]) => `${counts[kind].toLocaleString()} ${noun}${counts[kind] === 1 ? '' : 's'}`),
  );
}

/** @param {TreeRun} run */
export function describeRun(run) {
  return `${countRun(run)} only in ${run.group.label}`;
}

/**
 * The run at the top of the screen, when its bar is above it: the one to compress from there.
 * @param {{ index: RowIndex, layout: VirtualLayout, viewportTop: number }} view `viewportTop`: the top of the screen, from
 *   the top of the list, whose `layout` is buildVirtualRowLayout's
 * @returns {TreeRun | null}
 */
export function findRunInView({ index, layout, viewportTop }) {
  if (!index.runs) {
    return null;
  }

  /** @type {string | null | undefined} */
  let rowId = layout.rowIds[lowerBound(layout.bottoms, viewportTop + 1)];
  while (rowId && !index.runs.byEntry.has(rowId)) {
    rowId = index.rowsById.get(rowId)?.parentId;
  }
  return /** @type {Map<string | null | undefined, TreeRun>} */ (index.runs.byEntry).get(rowId) ?? null;
}
