import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import useWindowViewport from '../../hooks/useWindowViewport.js';
import {
  buildVirtualRows,
  getMeasurementScrollDelta,
  getRemainingScrollAnchorDelta,
  getRowJumpScrollTop,
  mergeMeasuredHeights,
  shouldApplyScrollAnchor,
  shouldDeferRowMeasurement,
  updateVirtualRowLayout,
} from '../../lib/treeLayout.js';
import { readPageScroll, scrollPage, scrollPageBy } from '../../lib/pageScroll.js';
import { isTouchDevice, runAfterNextPaint } from '../../lib/utils.js';
import { recallTree, rememberTree } from './treeMemory.js';

/** @import { RowJump } from '../../lib/rowJump.js' */
/** @import { RowIndex } from '../../lib/treeIndex.js' */
/** @import { TreeScreen, VirtualLayout } from '../../lib/treeLayout.js' */

/**
 * What a list shows, which its layout is made from.
 * @typedef {object} ListedRows
 * @property {RowIndex} index
 * @property {string[]} visibleRowIds
 * @property {Set<string>} collapsedIds
 * @property {Map<string, boolean>} detailOverrides
 * @property {boolean} detailed
 * @property {Set<string>} expandedTagIds
 * @property {TreeScreen} [screen] The screen the rows are laid out for.
 */
/** @typedef {ReturnType<typeof useMeasuredRowLayout>} MeasuredRowLayout */

// Tree virtualization comes in two hooks that the section calls around useTreeNavigation:
// useMeasuredRowLayout (the row offsets, with measured heights replacing estimates; no effects)
// and useVirtualRowWindow (viewport tracking, the rendered row window, and row measurement).
// Splitting them keeps the navigation effects running before the viewport and measurement
// effects, which is the order the virtualization was tuned against.

/** @param {ListedRows} rows */
export function useMeasuredRowLayout({ index, visibleRowIds, collapsedIds, detailOverrides, detailed, expandedTagIds, screen = 'wide' }) {
  const containerRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const pendingMeasuredHeightsRef = useRef(/** @type {Map<string, number>} */ (new Map()));
  const measuredHeightsRef = useRef(/** @type {Map<string, number>} */ (new Map()));
  const heightFlushFrameRef = useRef(0);
  const scrollIdleTimeoutRef = useRef(0);
  const scrollingRef = useRef(false);
  // A list that comes back to the page has the heights it had, so it is as tall, and its rows are where
  // they were.
  const [measuredHeights, setMeasuredHeights] = useState(
    /** @returns {Map<string, number>} */ () => recallTree(index).measuredHeights ?? new Map(),
  );
  const [containerTop, setContainerTop] = useState(0);
  // The last render's layout: when only measured heights changed, the next layout updates it rather
  // than building the whole list again (see updateVirtualRowLayout).
  const virtualLayoutRef = useRef(/** @type {VirtualLayout | null} */ (null));
  const virtualLayout = useMemo(
    () =>
      updateVirtualRowLayout(virtualLayoutRef.current, {
        rowIds: visibleRowIds,
        rowsById: index.listedById,
        collapsedIds,
        detailOverrides,
        defaultDetailed: detailed,
        measuredHeights,
        expandedTagIds,
        screen,
      }),
    [visibleRowIds, index.listedById, collapsedIds, detailOverrides, detailed, measuredHeights, expandedTagIds, screen],
  );
  virtualLayoutRef.current = virtualLayout;

  return {
    containerRef,
    pendingMeasuredHeightsRef,
    measuredHeightsRef,
    heightFlushFrameRef,
    scrollIdleTimeoutRef,
    scrollingRef,
    setMeasuredHeights,
    containerTop,
    setContainerTop,
    virtualLayout,
    virtualLayoutRef,
  };
}

/**
 * @param {ListedRows & { layout: MeasuredRowLayout, holdingJumpRef: { current: RowJump | null } }} options `holdingJumpRef`:
 *   the jump that keeps measured heights from scrolling the page while it settles.
 */
export function useVirtualRowWindow({
  layout,
  index,
  visibleRowIds,
  collapsedIds,
  detailOverrides,
  detailed,
  expandedTagIds,
  screen = 'wide',
  holdingJumpRef,
}) {
  const {
    containerRef,
    pendingMeasuredHeightsRef,
    measuredHeightsRef,
    heightFlushFrameRef,
    scrollIdleTimeoutRef,
    scrollingRef,
    setMeasuredHeights,
    containerTop,
    setContainerTop,
    virtualLayout,
    virtualLayoutRef,
  } = layout;
  // A list that comes back is drawn at once where the page returns to (see useToolPlaces).
  const { viewport, refreshViewport } = useWindowViewport(recallTree(index).viewport);
  useEffect(() => {
    rememberTree(index, { viewport });
  }, [index, viewport]);
  const virtualRows = useMemo(
    () =>
      buildVirtualRows({
        layout: virtualLayout,
        rowsById: index.listedById,
        containerTop,
        scrollY: viewport.scrollY,
        viewportHeight: viewport.height,
      }),
    [virtualLayout, index.listedById, containerTop, viewport.scrollY, viewport.height],
  );

  const resetMeasuredHeights = useCallback(() => {
    pendingMeasuredHeightsRef.current.clear();
    measuredHeightsRef.current = recallTree(index).measuredHeights ?? new Map();
    if (heightFlushFrameRef.current && typeof window !== 'undefined') {
      window.cancelAnimationFrame(heightFlushFrameRef.current);
      heightFlushFrameRef.current = 0;
    }
    setMeasuredHeights(measuredHeightsRef.current);
  }, [heightFlushFrameRef, index, measuredHeightsRef, pendingMeasuredHeightsRef, setMeasuredHeights]);

  const flushMeasuredHeights = useCallback(() => {
    heightFlushFrameRef.current = 0;
    const pendingEntries = Array.from(pendingMeasuredHeightsRef.current.entries());
    pendingMeasuredHeightsRef.current.clear();
    if (!pendingEntries.length) {
      return;
    }

    const currentMeasuredHeights = measuredHeightsRef.current;
    const nextMeasuredHeights = mergeMeasuredHeights(currentMeasuredHeights, pendingEntries);
    if (nextMeasuredHeights === currentMeasuredHeights) {
      return;
    }

    let scrollAnchorDelta = 0;
    if (typeof window !== 'undefined') {
      scrollAnchorDelta = getMeasurementScrollDelta({
        rowIds: visibleRowIds,
        rowsById: index.listedById,
        collapsedIds,
        detailOverrides,
        defaultDetailed: detailed,
        expandedTagIds,
        screen,
        currentMeasuredHeights,
        nextMeasuredHeights,
        // Where the page is now, which a jump may have scrolled far from where it was last drawn.
        viewportTop: Math.max(0, readPageScroll() - containerTop),
        currentLayout: virtualLayoutRef.current,
      });
    }

    measuredHeightsRef.current = nextMeasuredHeights;
    rememberTree(index, { measuredHeights: nextMeasuredHeights });
    const scrollYBefore = typeof window !== 'undefined' ? readPageScroll() : 0;
    flushSync(() => {
      setMeasuredHeights(nextMeasuredHeights);
    });

    if (typeof window !== 'undefined') {
      const remainingDelta = getRemainingScrollAnchorDelta({ delta: scrollAnchorDelta, scrollYBefore, scrollYAfter: readPageScroll() });
      if (shouldApplyScrollAnchor(remainingDelta, { touchDevice: isTouchDevice, suppressed: holdingJumpRef.current !== null })) {
        scrollPageBy(remainingDelta);
      }
    }
    // Not read here, `viewport.scrollY` makes this and the rows' `onHeightChange` new as the page
    // scrolls, so that the rows on the screen are measured again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    collapsedIds,
    containerTop,
    detailOverrides,
    detailed,
    expandedTagIds,
    heightFlushFrameRef,
    holdingJumpRef,
    index,
    measuredHeightsRef,
    pendingMeasuredHeightsRef,
    screen,
    setMeasuredHeights,
    viewport.scrollY,
    virtualLayoutRef,
    visibleRowIds,
  ]);

  /** @type {(rowId: string, height: number, options?: { immediate?: boolean }) => void} */
  const handleRowHeightChange = useCallback((rowId, height, { immediate = false } = {}) => {
    const hadMeasuredHeight = measuredHeightsRef.current.has(rowId);
    pendingMeasuredHeightsRef.current.set(rowId, height);

    if (typeof window === 'undefined') {
      flushMeasuredHeights();
      return;
    }

    if (immediate) {
      if (heightFlushFrameRef.current) {
        window.cancelAnimationFrame(heightFlushFrameRef.current);
        heightFlushFrameRef.current = 0;
      }
      queueMicrotask(flushMeasuredHeights);
      return;
    }

    if (shouldDeferRowMeasurement({ scrolling: scrollingRef.current, hadMeasuredHeight })) {
      return;
    }

    if (!heightFlushFrameRef.current) {
      heightFlushFrameRef.current = window.requestAnimationFrame(() => {
        flushMeasuredHeights();
      });
    }
  }, [flushMeasuredHeights, heightFlushFrameRef, measuredHeightsRef, pendingMeasuredHeightsRef, scrollingRef]);

  useEffect(() => {
    resetMeasuredHeights();
  }, [index, resetMeasuredHeights]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    scrollingRef.current = true;
    if (scrollIdleTimeoutRef.current) {
      window.clearTimeout(scrollIdleTimeoutRef.current);
    }

    scrollIdleTimeoutRef.current = window.setTimeout(() => {
      scrollIdleTimeoutRef.current = 0;
      scrollingRef.current = false;
      flushMeasuredHeights();
    }, 120);

    return undefined;
  }, [viewport.scrollY, flushMeasuredHeights, scrollIdleTimeoutRef, scrollingRef]);

  useEffect(
    () => () => {
      if (heightFlushFrameRef.current && typeof window !== 'undefined') {
        window.cancelAnimationFrame(heightFlushFrameRef.current);
      }
      if (scrollIdleTimeoutRef.current && typeof window !== 'undefined') {
        window.clearTimeout(scrollIdleTimeoutRef.current);
      }
    },
    [heightFlushFrameRef, scrollIdleTimeoutRef],
  );

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element || typeof window === 'undefined') {
      setContainerTop(0);
      return;
    }

    const nextTop = Math.round(element.getBoundingClientRect().top + readPageScroll());
    setContainerTop((current) => (current === nextTop ? current : nextTop));
  }, [containerRef, index, setContainerTop, viewport.layoutVersion]);

  return { viewport, refreshViewport, virtualRows, handleRowHeightChange };
}

/**
 * Scrolls towards a row that is outside the rendered window, to its offset in the list as it is now (which
 * may have opened to show the row since the jump to it was asked for). Nothing while the list does not show it.
 * @param {Pick<MeasuredRowLayout, 'containerRef' | 'containerTop' | 'virtualLayoutRef'>} layout
 * @param {string} rowId
 */
export function scrollToRowOffset({ containerRef, containerTop, virtualLayoutRef }, rowId) {
  const { offsets, rowIndexById } = /** @type {VirtualLayout} */ (virtualLayoutRef.current);
  const offset = offsets[/** @type {number} */ (rowIndexById.get(rowId))];
  if (offset != null) {
    const top = containerRef.current ? Math.round(containerRef.current.getBoundingClientRect().top + readPageScroll()) : containerTop;
    scrollPage(getRowJumpScrollTop({ containerTop: top, offset, viewportHeight: window.innerHeight }));
  }
}

/**
 * A jump to a row that is not in the page yet.
 * @typedef {{ rowId: string, applyRowHighlight: (rowElement: HTMLElement) => void, jump: RowJump }} UnrenderedRow
 */

/**
 * Scrolls to a row that is outside the rendered window: jumps to its estimated offset, then
 * corrects the position once the row has rendered and been measured, unless `jump` (see rowJump.js)
 * has ended. Each step waits for the page to draw first: on a busy browser, time alone runs out before
 * it has drawn any row where the page went.
 * @param {MeasuredRowLayout} layout
 * @param {UnrenderedRow} request
 */
export function scrollToMeasuredRow(layout, { rowId, applyRowHighlight, jump }) {
  jump.hold();
  scrollToRowOffset(layout, rowId);

  /** @param {number} attemptsLeft */
  const correctScroll = (attemptsLeft) => {
    if (jump.ended) {
      return;
    }

    const el = document.getElementById(`row-${rowId}`);
    if (el) {
      el.scrollIntoView({ block: 'start' });
      applyRowHighlight(el);
      runAfterNextPaint(() => {
        if (!jump.ended) {
          document.getElementById(`row-${rowId}`)?.scrollIntoView({ block: 'start' });
          jump.end();
        }
      }, 300);
      return;
    }

    if (attemptsLeft > 0) {
      scrollToRowOffset(layout, rowId);
      runAfterNextPaint(() => correctScroll(attemptsLeft - 1), 200);
      return;
    }

    jump.end();
  };

  runAfterNextPaint(() => correctScroll(3), 200);
}
