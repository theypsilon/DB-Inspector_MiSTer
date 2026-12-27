import { joinNames } from './compare.js';
import { lowerBound } from './treeLayout.js';

// Runs of compared entries: many in a row that only the same databases have, such as the folders one of
// them added. A bar in the list goes before each run, says what it holds, and compresses it into the bar.

// How many rows a run takes at least, with everything inside its entries.
const RUN_MIN_ROWS = 10;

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
 * @property {import('./compare.js').SideGroup} group The databases that have its entries.
 * @property {{ archives: number, folders: number, files: number }} counts Of its entries and everything inside them.
 * @property {string | null} parentId
 * @property {number} depth
 * @property {string[]} childIds None: nothing is inside the bar.
 * @property {boolean} endsLevel Whether its last entry is the last of its folder.
 */

/** @typedef {{ byId: Map<string, TreeRun>, byEntry: Map<string, TreeRun> }} TreeRuns */

/**
 * The runs of a row index (see treeIndex.js): consecutive entries of a folder, two or more, that only the
 * same databases have, like everything inside them. An entry is in one run at most, the outermost.
 * @param {{ rootIds: string[], rowsById: Map<string, any> }} index
 * @returns {TreeRuns | null} null without any, as in databases that are not compared
 */
export function findTreeRuns({ rootIds, rowsById }) {
  /** @type {TreeRuns} */
  const runs = { byId: new Map(), byEntry: new Map() };

  const countRows = (rowIds, counts = { archives: 0, folders: 0, files: 0 }) => {
    for (const rowId of rowIds) {
      const row = rowsById.get(rowId);
      counts[row.type === 'archive' ? 'archives' : row.node.kind === 'folder' ? 'folders' : 'files'] += 1;
      countRows(row.childIds, counts);
    }
    return counts;
  };

  const visit = (siblingIds) => {
    const groups = siblingIds.map((rowId) => findOnlyGroup(rowsById.get(rowId)));
    for (let start = 0, end; start < siblingIds.length; start = end) {
      end = start + 1;
      while (groups[start] && groups[end] === groups[start]) {
        end += 1;
      }

      const entryIds = siblingIds.slice(start, end);
      const counts = entryIds.length > 1 ? countRows(entryIds) : null;
      if (!counts || counts.archives + counts.folders + counts.files < RUN_MIN_ROWS) {
        entryIds.forEach((rowId) => visit(rowsById.get(rowId).childIds));
        continue;
      }

      const { parentId, depth } = rowsById.get(entryIds[0]);
      const id = `run:${entryIds[0]}`;
      /** @type {TreeRun} */
      const run = { id, type: 'run', entryIds, group: groups[start], counts, parentId, depth, childIds: [], endsLevel: end === siblingIds.length };
      runs.byId.set(id, run);
      entryIds.forEach((rowId) => runs.byEntry.set(rowId, run));
    }
  };

  visit(rootIds);
  return runs.byId.size ? runs : null;
}

// The databases that have an entry and everything inside it, when others do not have any of it.
function findOnlyGroup(row) {
  const comparison = (row.type === 'archive' ? row.archive : row.node).comparison;
  if (comparison?.status !== 'partial') {
    return null;
  }

  const { group, inside } = comparison;
  return !inside || inside.partial.every((part) => part.group === group) ? group : null;
}

/** What a run holds: "164 folders and 492 files". @param {TreeRun} run */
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
 * @param {{ index: any, layout: any, viewportTop: number }} view `viewportTop`: the top of the screen, from
 *   the top of the list, whose `layout` is buildVirtualRowLayout's
 * @returns {TreeRun | null}
 */
export function findRunInView({ index, layout, viewportTop }) {
  if (!index.runs) {
    return null;
  }

  let rowId = layout.rowIds[lowerBound(layout.bottoms, viewportTop + 1)];
  while (rowId && !index.runs.byEntry.has(rowId)) {
    rowId = index.rowsById.get(rowId)?.parentId;
  }
  return index.runs.byEntry.get(rowId) ?? null;
}
