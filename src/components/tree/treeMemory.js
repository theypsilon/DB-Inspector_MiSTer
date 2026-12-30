// What each tree list showed when it was last on the page, by its row index: which rows were closed,
// showed details or all their tags, the heights they were measured with, and where the window was. The
// page shows one of its tools at a time, and a list that comes back with its tool has the index it had,
// so it is as it was left, in the same place. A list of something else has another index, and starts
// afresh.

/**
 * @typedef {object} TreeMemory
 * @property {Set<string>} [collapsedIds]
 * @property {Map<string, boolean>} [detailOverrides]
 * @property {Set<string>} [expandedTagIds]
 * @property {Map<string, number>} [measuredHeights]
 * @property {{ scrollY: number, height: number, layoutVersion: number }} [viewport]
 */

/** @type {WeakMap<object, TreeMemory>} */
const memories = new WeakMap();

/** @param {object} index @returns {TreeMemory} */
export function recallTree(index) {
  return memories.get(index) ?? {};
}

/** @param {object} index @param {TreeMemory} memory What changed of it. */
export function rememberTree(index, memory) {
  memories.set(index, { ...memories.get(index), ...memory });
}
