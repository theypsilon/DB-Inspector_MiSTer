// Tree row styling and the virtualization layout math (row offsets, visible window, scroll
// anchoring). Changes here must be re-verified in a real browser, including against a real database.

/** @import { CSSProperties } from 'react' */
/** @import { EntryComparison } from './compare.js' */
/** @import { ListedRow, RowLookup } from './treeIndex.js' */

export const TREE_OVERSCAN_PX = 900;

// Row styles set CSS custom properties, which React's style type does not list.
/** @param {number} depth */
export function buildTreeDepthStyle(depth) {
  return /** @type {CSSProperties} */ ({ '--tree-depth': depth });
}

/** @param {number} depth */
export function buildTreeGuideStyle(depth) {
  return /** @type {CSSProperties} */ ({ '--tree-guide-depth': depth });
}

/** @type {Record<string, string>} */
const CORNER_RADII = { outer: 'var(--tree-corner-outer)', step: 'var(--tree-corner-step)', none: '0px' };

/**
 * How a row draws its part of the outline around the list (see rowOutline).
 * @typedef {{ topLine: boolean, bottomLine: boolean, corners: string }} RowOutline
 */

/**
 * A row to render: its place in the list, and its part of the outline and of the guides.
 * @typedef {RowOutline & { rowId: string, top: number, height: number, trimTopGuide: boolean, trimBottomGuide: boolean }} VirtualRow
 */

/**
 * A row at `top`, drawn over `height` (its place in the list) with the lines and corners `rowOutline`
 * gives it. Without a height (a row outside the virtual list), it is drawn as a card on its own.
 * @param {number} top
 * @param {Partial<Omit<VirtualRow, 'height' | 'corners'>> & { height?: number | null, corners?: string | null }} [row]
 */
export function buildVirtualRowStyle(
  top,
  { trimTopGuide = false, trimBottomGuide = false, height = null, topLine = true, bottomLine = true, corners = null } = {},
) {
  return /** @type {CSSProperties} */ ({
    position: 'absolute',
    top: `${top}px`,
    left: 0,
    right: 0,
    '--tree-guide-top-overlap': trimTopGuide ? '0px' : 'var(--tree-guide-overlap)',
    '--tree-guide-bottom-overlap': trimBottomGuide ? '0px' : 'var(--tree-guide-overlap)',
    ...(height == null ? {} : { '--tree-row-height': `${height}px` }),
    '--tree-row-top-line': topLine ? '1px' : '0px',
    '--tree-row-bottom-line': bottomLine ? '1px' : '0px',
    ...(corners == null ? {} : { '--tree-row-corners': corners.split(' ').map((corner) => CORNER_RADII[corner]).join(' ') }),
  });
}

/**
 * How a row draws its part of the outline around the list. The rows touch, and each line between
 * two rows is drawn by one of them only, so it is as thick as the rows' sides at any zoom: the
 * wider row draws it (a row is wider the less it is indented), or the lower one when both are as
 * wide. A row owns the corners it draws, and the outline's outer corners are rounded: the list's
 * four (`outer`), and those where it steps in under a row or back out after one (`step`). Corners
 * run top left, top right, bottom right, bottom left.
 * @param {string[]} rowIds
 * @param {RowLookup} rowsById
 * @param {number} index
 * @returns {RowOutline}
 */
export function rowOutline(rowIds, rowsById, index) {
  /** @param {number} at */
  const depthAt = (at) => rowsById.get(rowIds[at])?.depth ?? 0;
  const depth = depthAt(index);
  const first = index === 0;
  const last = index === rowIds.length - 1;
  const stepsIn = !first && depth > depthAt(index - 1);
  const stepsOut = !first && depth < depthAt(index - 1);
  const nextStepsIn = !last && depthAt(index + 1) > depth;
  return {
    topLine: !stepsIn,
    bottomLine: last || nextStepsIn,
    corners: [
      first ? 'outer' : stepsOut ? 'step' : 'none',
      first ? 'outer' : 'none',
      last ? 'outer' : 'none',
      last ? 'outer' : nextStepsIn ? 'step' : 'none',
    ].join(' '),
  };
}

/**
 * The screens a tree lays its rows out for: 'wide', 'narrow' (NARROW_SCREEN_QUERY in utils.js:
 * headings stacked, files' tags left to their details) and 'phone' (PHONE_SCREEN_QUERY: headings
 * just the row's name until its details show). A row is measured apart on each.
 * @typedef {'wide' | 'narrow' | 'phone'} TreeScreen
 */

/**
 * A row's measured height depends on what it shows: open or collapsed, its details, and all its
 * tags (`tagsExpanded`) or only the first few, or in a comparison those that differ.
 * @param {string} rowId
 * @param {{ collapsed: boolean, detailsVisible: boolean, tagsExpanded?: boolean, screen?: TreeScreen }} state
 */
export function getRowMeasurementKey(rowId, { collapsed, detailsVisible, tagsExpanded = false, screen = 'wide' }) {
  return `${rowId}:${collapsed ? '1' : '0'}:${detailsVisible ? '1' : '0'}:${tagsExpanded ? '1' : '0'}:${screen}`;
}

/**
 * The row a measurement key was made for: the key without the four parts getRowMeasurementKey adds
 * after the row's ID (which may hold colons itself).
 * @param {string} key
 */
function getMeasurementKeyRowId(key) {
  let end = key.length;
  for (let part = 0; part < 4; part += 1) {
    end = key.lastIndexOf(':', end - 1);
  }
  return key.slice(0, end);
}

/**
 * Whether a row leaves its tags off its line: a file on a narrow screen (NARROW_SCREEN_QUERY in
 * utils.js), unless its details show, or all its tags were asked for or hold the find-in-page match.
 * Folders and archives keep theirs, and so does a compared file, whose line has only the tags that
 * differ, except on a phone, where its details say what differs.
 * @param {ListedRow | null | undefined} row
 * @param {{ narrow: boolean, phone?: boolean, detailsVisible: boolean, tagsExpanded: boolean }} state
 */
export function rowTagsHidden(row, { narrow, phone = false, detailsVisible, tagsExpanded }) {
  return Boolean(
    narrow &&
      row &&
      row.type !== 'archive' &&
      row.node?.kind === 'file' &&
      !detailsVisible &&
      !tagsExpanded &&
      (phone || !row.node.comparison),
  );
}

/** @type {Set<string>} */
const NO_ROW_IDS = new Set();

/**
 * What a layout is built from: the rows the list shows, what each one shows, and the heights measured so
 * far, by getRowMeasurementKey.
 * @typedef {object} LayoutSource
 * @property {string[]} rowIds
 * @property {RowLookup} rowsById
 * @property {Set<string>} collapsedIds
 * @property {Map<string, boolean>} detailOverrides
 * @property {boolean} defaultDetailed
 * @property {Map<string, number>} measuredHeights
 * @property {Set<string>} [expandedTagIds]
 * @property {TreeScreen} [screen]
 */

/**
 * Where each row of a list starts and ends, from the top of the list.
 * @typedef {object} VirtualLayout
 * @property {string[]} rowIds
 * @property {Map<string, number>} rowIndexById
 * @property {number[]} offsets
 * @property {number[]} bottoms
 * @property {number} totalHeight
 */

/**
 * What each layout was built from (buildVirtualRowLayout's arguments) and its rows' heights, for
 * updateVirtualRowLayout.
 * @type {WeakMap<VirtualLayout, { source: LayoutSource, heights: number[] }>}
 */
const layoutSources = new WeakMap();
/**
 * For measured heights from mergeMeasuredHeights: the heights they were merged into, and the keys
 * whose height changed.
 * @type {WeakMap<Map<string, number>, { from: Map<string, number>, keys: string[] }>}
 */
const measuredHeightChanges = new WeakMap();

/**
 * @param {VirtualLayout} layout
 * @param {LayoutSource} source
 * @param {number[]} heights
 */
function withSource(layout, source, heights) {
  layoutSources.set(layout, { source: { ...source }, heights });
  return layout;
}

/** @param {LayoutSource} source */
export function buildVirtualRowLayout(source) {
  const {
    rowIds,
    rowsById,
    collapsedIds,
    detailOverrides,
    defaultDetailed,
    measuredHeights,
    expandedTagIds = NO_ROW_IDS,
    screen = 'wide',
  } = source;
  if (!rowIds.length) {
    return withSource(
      {
        rowIds: [],
        rowIndexById: new Map(),
        offsets: [],
        bottoms: [],
        totalHeight: 0,
      },
      source,
      [],
    );
  }

  /** @type {number[]} */
  const heights = new Array(rowIds.length);
  /** @type {number[]} */
  const offsets = new Array(rowIds.length);
  /** @type {number[]} */
  const bottoms = new Array(rowIds.length);
  /** @type {Map<string, number>} */
  const rowIndexById = new Map();
  let totalHeight = 0;

  for (let index = 0; index < rowIds.length; index += 1) {
    const rowId = rowIds[index];
    const row = rowsById.get(rowId);
    rowIndexById.set(rowId, index);
    const collapsed = collapsedIds.has(rowId);
    const detailsVisible = detailOverrides.get(rowId) ?? defaultDetailed;
    const tagsExpanded = expandedTagIds.has(rowId);
    const measuredHeight = measuredHeights.get(getRowMeasurementKey(rowId, { collapsed, detailsVisible, tagsExpanded, screen }));
    const rowHeight =
      measuredHeight ?? estimateRowHeight(row, { collapsed, detailsVisible, screen });

    // Rows touch: each one starts where the one above ends.
    heights[index] = rowHeight;
    offsets[index] = totalHeight;
    bottoms[index] = totalHeight + rowHeight;
    totalHeight += rowHeight;
  }

  return withSource(
    {
      rowIds,
      rowIndexById,
      offsets,
      bottoms,
      totalHeight,
    },
    source,
    heights,
  );
}

/**
 * The layout buildVirtualRowLayout would build from `source`, updated from `previous` when nothing
 * but measured heights changed since it was built, and those heights were merged into its own
 * (mergeMeasuredHeights): only the rows whose height changed are read, and only the offsets from
 * the first of them on are added up again, as the build adds them. Otherwise it is built again.
 * Building the whole layout for each batch of rows measured while scrolling took most of each frame
 * on a large tree (226 combined databases, about 100,000 rows).
 * @param {VirtualLayout | null} previous
 * @param {LayoutSource} source
 */
export function updateVirtualRowLayout(previous, source) {
  const built = previous ? layoutSources.get(previous) : null;
  if (!built || !sameLayoutSourceApartFromHeights(built.source, source)) {
    return buildVirtualRowLayout(source);
  }

  const { measuredHeights } = source;
  if (built.source.measuredHeights === measuredHeights) {
    return /** @type {VirtualLayout} */ (previous);
  }

  const change = measuredHeightChanges.get(measuredHeights);
  if (!change || change.from !== built.source.measuredHeights) {
    return buildVirtualRowLayout(source);
  }

  const { collapsedIds, detailOverrides, defaultDetailed, expandedTagIds = NO_ROW_IDS, screen = 'wide' } = source;
  const { rowIds, rowIndexById } = /** @type {VirtualLayout} */ (previous);
  let heights = built.heights;
  let first = rowIds.length;
  for (const key of change.keys) {
    // A key counts only for a row in the list, in the state it was measured in, as in the build.
    const rowId = getMeasurementKeyRowId(key);
    const index = rowIndexById.get(rowId);
    if (index == null) {
      continue;
    }

    const rowKey = getRowMeasurementKey(rowId, {
      collapsed: collapsedIds.has(rowId),
      detailsVisible: detailOverrides.get(rowId) ?? defaultDetailed,
      tagsExpanded: expandedTagIds.has(rowId),
      screen,
    });
    if (rowKey !== key) {
      continue;
    }

    if (heights === built.heights) {
      heights = heights.slice();
    }
    heights[index] = /** @type {number} */ (measuredHeights.get(key));
    first = Math.min(first, index);
  }

  if (first === rowIds.length) {
    return withSource({ .../** @type {VirtualLayout} */ (previous) }, source, heights);
  }

  const offsets = /** @type {VirtualLayout} */ (previous).offsets.slice();
  const bottoms = /** @type {VirtualLayout} */ (previous).bottoms.slice();
  let totalHeight = offsets[first];
  for (let index = first; index < rowIds.length; index += 1) {
    const rowHeight = heights[index];
    offsets[index] = totalHeight;
    bottoms[index] = totalHeight + rowHeight;
    totalHeight += rowHeight;
  }

  return withSource({ rowIds, rowIndexById, offsets, bottoms, totalHeight }, source, heights);
}

/**
 * Whether two layouts' arguments are the same but for their measured heights.
 * @param {LayoutSource} left
 * @param {LayoutSource} right
 */
function sameLayoutSourceApartFromHeights(left, right) {
  const keys = /** @type {Set<keyof LayoutSource>} */ (new Set([...Object.keys(left), ...Object.keys(right)]));
  keys.delete('measuredHeights');
  for (const key of keys) {
    if (left[key] !== right[key]) {
      return false;
    }
  }
  return true;
}

/**
 * @param {{
 *   layout: VirtualLayout,
 *   rowsById: RowLookup,
 *   containerTop: number,
 *   scrollY: number,
 *   viewportHeight: number,
 * }} list
 * @returns {{ totalHeight: number, items: VirtualRow[] }}
 */
export function buildVirtualRows({
  layout,
  rowsById,
  containerTop,
  scrollY,
  viewportHeight,
}) {
  if (!layout.rowIds.length) {
    return {
      totalHeight: 0,
      items: [],
    };
  }

  const { rowIds, rowIndexById, offsets, bottoms, totalHeight } = layout;
  const viewportTop = scrollY - containerTop - TREE_OVERSCAN_PX;
  const viewportBottom = scrollY + viewportHeight - containerTop + TREE_OVERSCAN_PX;
  const startIndex = lowerBound(bottoms, viewportTop);
  const endIndex = Math.min(rowIds.length, upperBound(offsets, viewportBottom));

  /** @type {Set<number>} */
  const renderedIndexes = new Set();
  for (let index = startIndex; index < endIndex; index += 1) {
    renderedIndexes.add(index);
  }

  // Always render rows that would be visible if the section were at the top of the
  // viewport. This keeps content in the DOM for sections below the initial scroll
  // position, avoiding empty sections when the page first loads or a filter changes.
  const sectionBaselineEnd = Math.min(rowIds.length, upperBound(offsets, viewportHeight));
  for (let i = 0; i < sectionBaselineEnd; i += 1) {
    renderedIndexes.add(i);
  }

  if (startIndex < rowIds.length) {
    let ancestorRowId = rowsById.get(rowIds[startIndex])?.parentId ?? null;
    while (ancestorRowId) {
      const ancestorIndex = rowIndexById.get(ancestorRowId);
      if (ancestorIndex == null) {
        break;
      }

      renderedIndexes.add(ancestorIndex);
      ancestorRowId = rowsById.get(ancestorRowId)?.parentId ?? null;
    }
  }

  const sortedIndexes = Array.from(renderedIndexes).sort((left, right) => left - right);
  if (!sortedIndexes.length) {
    sortedIndexes.push(Math.max(0, Math.min(rowIds.length - 1, startIndex)));
  }
  /** @type {VirtualRow[]} */
  const items = [];

  for (const index of sortedIndexes) {
    items.push({
      rowId: rowIds[index],
      top: offsets[index],
      height: bottoms[index] - offsets[index],
      ...rowOutline(rowIds, rowsById, index),
      trimTopGuide: index === sortedIndexes[0] && sortedIndexes[0] > 0,
      trimBottomGuide:
        index === sortedIndexes[sortedIndexes.length - 1] &&
        sortedIndexes[sortedIndexes.length - 1] < rowIds.length - 1,
    });
  }

  return {
    totalHeight,
    items,
  };
}

/** @param {{ currentLayout: VirtualLayout, nextLayout: VirtualLayout, viewportTop: number }} layouts */
export function getViewportAnchorOffsetDelta({ currentLayout, nextLayout, viewportTop }) {
  if (!currentLayout.rowIds.length || !nextLayout.rowIds.length) {
    return 0;
  }

  // The first row with any of it on the screen: the one above ends where it starts when a jump put it
  // right at the top.
  const anchorIndex = upperBound(currentLayout.bottoms, viewportTop);
  if (anchorIndex === currentLayout.rowIds.length) {
    // The screen is past the list, and what it shows moves with the list's end.
    return nextLayout.totalHeight - currentLayout.totalHeight;
  }

  const anchorRowId = currentLayout.rowIds[anchorIndex];
  const nextAnchorIndex = nextLayout.rowIndexById.get(anchorRowId);

  if (nextAnchorIndex == null) {
    return 0;
  }

  return nextLayout.offsets[nextAnchorIndex] - currentLayout.offsets[anchorIndex];
}

/**
 * The measured row heights after `pendingEntries` ([key, height]) arrive: the same map when none
 * of them changes a height.
 * @param {Map<string, number>} measuredHeights
 * @param {Iterable<[string, number]>} pendingEntries
 */
export function mergeMeasuredHeights(measuredHeights, pendingEntries) {
  let next = measuredHeights;
  /** @type {string[]} */
  const changedKeys = [];
  for (const [key, height] of pendingEntries) {
    if (next.get(key) === height) {
      continue;
    }

    if (next === measuredHeights) {
      next = new Map(measuredHeights);
    }
    next.set(key, height);
    changedKeys.push(key);
  }

  if (next !== measuredHeights) {
    // For updateVirtualRowLayout. Only the last merge is kept, so that each map of heights does not
    // keep every map before it.
    measuredHeightChanges.delete(measuredHeights);
    measuredHeightChanges.set(next, { from: measuredHeights, keys: changedKeys });
  }
  return next;
}

/**
 * How far the page must scroll so that the row at the top of the viewport stays put when rows are
 * re-measured: measured heights replace estimates above it, which moves it. `currentLayout`, the
 * layout the page shows, if any, is used rather than built again when it was built from the same
 * arguments (see updateVirtualRowLayout).
 * @param {Omit<LayoutSource, 'measuredHeights'> & {
 *   currentMeasuredHeights: Map<string, number>,
 *   nextMeasuredHeights: Map<string, number>,
 *   viewportTop: number,
 *   currentLayout?: VirtualLayout | null,
 * }} change
 */
export function getMeasurementScrollDelta({
  rowIds,
  rowsById,
  collapsedIds,
  detailOverrides,
  defaultDetailed,
  expandedTagIds = NO_ROW_IDS,
  screen = 'wide',
  currentMeasuredHeights,
  nextMeasuredHeights,
  viewportTop,
  currentLayout = null,
}) {
  if (!rowIds.length) {
    return 0;
  }

  /**
   * @param {VirtualLayout | null} previous
   * @param {Map<string, number>} measuredHeights
   */
  const layoutFor = (previous, measuredHeights) =>
    updateVirtualRowLayout(previous, { rowIds, rowsById, collapsedIds, detailOverrides, defaultDetailed, measuredHeights, expandedTagIds, screen });
  const current = layoutFor(currentLayout, currentMeasuredHeights);
  return getViewportAnchorOffsetDelta({
    currentLayout: current,
    nextLayout: layoutFor(current, nextMeasuredHeights),
    viewportTop,
  });
}

/**
 * What is left to scroll of a re-measurement's `delta` once its heights apply: when they make the
 * page shorter than its scroll position allows, as at the bottom of the page, the browser pulls the
 * scroll position back by itself (from `scrollYBefore` to `scrollYAfter`), and that already moved
 * the rows.
 * @param {{ delta: number, scrollYBefore: number, scrollYAfter: number }} scroll
 */
export function getRemainingScrollAnchorDelta({ delta, scrollYBefore, scrollYAfter }) {
  return delta - (scrollYAfter - scrollYBefore);
}

/**
 * Whether to scroll by a re-measurement's delta: not on touch devices, not for a couple of pixels,
 * and not while a jump to a row is settling.
 * @param {number} delta
 * @param {{ touchDevice: boolean, suppressed: boolean }} state
 */
export function shouldApplyScrollAnchor(delta, { touchDevice, suppressed }) {
  return !touchDevice && Math.abs(delta) > 2 && !suppressed;
}

/**
 * While the page scrolls, a row that was measured before waits for the scroll to stop before its
 * new height applies, so rows do not jump under the pointer.
 * @param {{ scrolling: boolean, hadMeasuredHeight: boolean }} state
 */
export function shouldDeferRowMeasurement({ scrolling, hadMeasuredHeight }) {
  return scrolling && hadMeasuredHeight;
}

/**
 * Where to scroll to bring a row that is not rendered yet to the middle of the viewport, from its
 * offset in the layout.
 * @param {{ containerTop: number, offset: number, viewportHeight: number }} row
 */
export function getRowJumpScrollTop({ containerTop, offset, viewportHeight }) {
  return containerTop + offset - viewportHeight / 2;
}

/**
 * A row's height before it is measured. The estimates keep the ratios to the measured heights they
 * were tuned with (a file with a line of tags measures about 101px, a row without tags 61px, and a
 * file with its details about 353px), which the scrolling of the virtual tree relies on.
 * @param {ListedRow | undefined} row
 * @param {{ collapsed: boolean, detailsVisible: boolean, screen?: TreeScreen }} state
 */
export function estimateRowHeight(row, { collapsed, detailsVisible, screen = 'wide' }) {
  if (!row) {
    return 129;
  }

  // The bar of a run is one line, or two on a phone (measured at 40px and 62px), estimated in the
  // same proportions.
  if (row.type === 'run') {
    return screen === 'phone' ? 75 : 49;
  }

  // A compared row has a line of tags, without its details, only when some of them differ.
  const lacksTagLine = !detailsVisible && row.node?.comparison?.tagDifferences.length === 0;

  // On a phone, a file or folder without its details is its name, and a folder's line of tags
  // (measured at 49px and 89px), estimated in the proportions above: 123 to 101 for a file, 104 to
  // 101 for a folder.
  if (screen === 'phone' && row.type !== 'archive' && !detailsVisible) {
    return row.node.kind !== 'folder' ? 60 : lacksTagLine ? 51 : 92;
  }

  if (row.type === 'archive') {
    let estimate = 129 + estimateDifferencesHeight(row.archive.comparison, screen);
    if (detailsVisible) {
      estimate += 120;
    }

    if (row.archive.issues.length) {
      estimate += Math.min(row.archive.issues.length, 4) * 42;
    }

    if (!collapsed && !row.childIds.length) {
      estimate += 48;
    }

    return estimate;
  }

  if (row.node.kind === 'file' && collapsed) {
    return 86;
  }

  const isFolder = row.node.kind === 'folder';
  let estimate = (isFolder ? 104 : 123) + estimateDifferencesHeight(row.node.comparison, screen);
  if (detailsVisible) {
    estimate += 125;
  }
  // On a narrow screen, where headings stack, a row without that line measures 104px.
  if (lacksTagLine && screen === 'wide') {
    estimate -= isFolder ? 41 : 49;
  }

  return estimate;
}

/**
 * What differs in a compared row, which it shows without its details: each field takes a label and a
 * line for each version of its value, and a wide screen shows two fields side by side (one line of
 * fields of two databases measures about 97px).
 * @param {EntryComparison | undefined} comparison
 * @param {TreeScreen} screen
 */
function estimateDifferencesHeight(comparison, screen) {
  if (!comparison?.differences.length) {
    return 0;
  }

  const { differences } = comparison;
  const columns = screen === 'wide' ? 2 : 1;
  let height = 0;
  for (let index = 0; index < differences.length; index += columns) {
    height += 39 + 31 * Math.max(...differences.slice(index, index + columns).map(({ versions }) => versions.length));
  }
  return height;
}

/**
 * @param {number[]} values
 * @param {number} target
 */
export function lowerBound(values, target) {
  let low = 0;
  let high = values.length;

  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] < target) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}

/**
 * @param {number[]} values
 * @param {number} target
 */
export function upperBound(values, target) {
  let low = 0;
  let high = values.length;

  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] <= target) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}
