import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import RunRow from './RunRow.jsx';
import TreeEntryRow from './TreeEntryRow.jsx';
import { buildVirtualRowStyle, getRowMeasurementKey, rowTagsHidden } from '../../lib/treeLayout.js';
import { fitTagCount, getRowTags } from '../../lib/tagFit.js';

/** @import { TagFitMetrics } from '../../lib/tagFit.js' */
/** @import { ListedRow } from '../../lib/treeIndex.js' */
/** @import { TreeScreen } from '../../lib/treeLayout.js' */
/** @import { TreeEntryRowProps } from './TreeEntryRow.jsx' */

/** What a row shows, whoever places it. @typedef {Omit<TreeEntryRowProps, 'containerRef' | 'virtualStyle'>} ShownRowProps */

// A TreeEntryRow, or the bar of a run (RunRow), placed at its virtual offset, and drawn over its place
// in the list with its part of the list's outline (see rowOutline). It reports its rendered height so
// the list can replace the estimated height with the measured one. Keeping this apart from TreeEntryRow
// means a new `onHeightChange` (which changes as the page scrolls) re-measures the row without
// re-rendering its content. It counts the tags that fit on the row's line from the list's `tagFit`
// widths; when that count changes the row's height, its resize observer measures it again, as for any
// other change of width.
/**
 * @typedef {object} VirtualRowProps
 * @property {(rowId: string, height: number, options?: { immediate?: boolean }) => void} onHeightChange
 * @property {number} virtualTop
 * @property {number} virtualHeight
 * @property {boolean} topLine
 * @property {boolean} bottomLine
 * @property {string} corners
 * @property {boolean} [trimTopGuide]
 * @property {boolean} [trimBottomGuide]
 * @property {TagFitMetrics | null} [tagFit]
 * @property {TreeScreen} [screen] the screen the row is laid out for
 */
const VirtualTreeEntryRow = memo(
  /** @param {VirtualRowProps & Omit<ShownRowProps, 'row'> & { row: ListedRow }} props */
  function VirtualTreeEntryRow({
  onHeightChange,
  virtualTop,
  virtualHeight,
  topLine,
  bottomLine,
  corners,
  trimTopGuide,
  trimBottomGuide,
  tagFit = null,
  screen = 'wide',
  ...rowProps
}) {
  const { row, collapsed, detailsVisible, tagsExpanded, tagsRevealed } = rowProps;
  const allTags = Boolean(tagsExpanded || tagsRevealed);
  const tagsHidden = rowTagsHidden(row, { narrow: screen !== 'wide', phone: screen === 'phone', detailsVisible, tagsExpanded: allTags });
  const tags = getRowTags(row);
  const tagsShown = useMemo(() => fitTagCount(tags, tagFit, row.depth), [tags, tagFit, row.depth]);
  const rowRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const previousMeasurementSignatureRef = useRef(/** @type {string | null} */ (null));
  const virtualStyle = useMemo(
    () =>
      buildVirtualRowStyle(virtualTop, {
        trimTopGuide,
        trimBottomGuide,
        height: virtualHeight,
        topLine,
        bottomLine,
        corners,
      }),
    [bottomLine, corners, topLine, trimBottomGuide, trimTopGuide, virtualHeight, virtualTop],
  );

  useLayoutEffect(() => {
    const element = rowRef.current;
    if (!element) {
      return undefined;
    }

    const measurementSignature = `${collapsed ? '1' : '0'}:${detailsVisible ? '1' : '0'}:${allTags ? '1' : '0'}:${screen}`;
    const measurementKey = getRowMeasurementKey(row.id, { collapsed, detailsVisible, tagsExpanded: allTags, screen });
    const previousMeasurementSignature = previousMeasurementSignatureRef.current;
    const shouldFlushImmediately =
      previousMeasurementSignature !== null && previousMeasurementSignature !== measurementSignature;
    previousMeasurementSignatureRef.current = measurementSignature;

    const reportHeight = (immediate = false) => {
      onHeightChange(measurementKey, Math.ceil(element.getBoundingClientRect().height), { immediate });
    };

    reportHeight(shouldFlushImmediately);

    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const observer = new ResizeObserver(() => {
      reportHeight();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [row.id, collapsed, detailsVisible, allTags, screen, onHeightChange]);

  if (row.type === 'run') {
    return <RunRow run={row} compressed={collapsed} onToggle={rowProps.onToggleCollapsed} containerRef={rowRef} virtualStyle={virtualStyle} />;
  }

  return (
    <TreeEntryRow
      {.../** @type {ShownRowProps} */ (rowProps)}
      tagsShown={tagsShown}
      tagsHidden={tagsHidden}
      phone={screen === 'phone'}
      containerRef={rowRef}
      virtualStyle={virtualStyle}
    />
  );
});

export default VirtualTreeEntryRow;
