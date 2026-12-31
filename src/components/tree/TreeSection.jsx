import { memo, useEffect, useMemo, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import CollapsibleSection from '../ui/CollapsibleSection.jsx';
import SectionControls from '../ui/SectionControls.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ScrollToSectionTopButton from '../ui/ScrollToSectionTopButton.jsx';
import VirtualTreeEntryRow from './VirtualTreeEntryRow.jsx';
import CompressRunButton from './CompressRunButton.jsx';
import GhostParentRow from './GhostParentRow.jsx';
import TagFitProbe from './TagFitProbe.jsx';
import useTreeRowState from './useTreeRowState.js';
import useTreeNavigation from './useTreeNavigation.js';
import useGhostParent from './useGhostParent.js';
import { scrollToMeasuredRow, scrollToRowOffset, useMeasuredRowLayout, useVirtualRowWindow } from './useVirtualTree.js';
import useMediaQuery from '../../hooks/useMediaQuery.js';
import { setSetMembership } from '../../lib/treeIndex.js';
import { findRunInView } from '../../lib/treeRuns.js';
import { NARROW_SCREEN_QUERY, PHONE_SCREEN_QUERY, collectTextMatchRanges } from '../../lib/utils.js';

/** @import { CSSProperties } from 'react' */
/** @import { DownloadError } from '../../lib/downloads.js' */
/** @import { CurrentMatch } from '../../lib/search.js' */
/** @import { TagFitMetrics } from '../../lib/tagFit.js' */
/** @import { RowIndex } from '../../lib/treeIndex.js' */
/** @import { TreeScreen } from '../../lib/treeLayout.js' */
/** @import { TreeRun } from '../../lib/treeRuns.js' */

/**
 * A collapsible tree list that renders only the rows near the viewport (plus overscan), with its
 * expand/collapse controls, empty state, and scroll-to-top button.
 * @typedef {object} TreeSectionProps
 * @property {string} label
 * @property {string} title
 * @property {string} listClassName
 * @property {string} emptyMessage
 * @property {RowIndex} index the section's
 * @property {boolean} detailed
 * @property {string | null} [anchorRowId]
 * @property {string | null} [altAnchorRowId]
 * @property {() => void} [onAnchorHandled]
 * @property {CurrentMatch | null} [searchMatch]
 * @property {string} [searchQuery]
 * @property {string} anchor
 * @property {(error: DownloadError) => void} [onDownloadError]
 * @property {(image: { name: string, url: string }) => void} [onViewImage]
 * @property {() => void} [onOpenExplorer] Offers the explorer among the section's controls.
 */
const TreeSection = memo(/** @param {TreeSectionProps} props */ function TreeSection({
  label,
  title,
  listClassName,
  emptyMessage,
  index,
  detailed,
  anchorRowId,
  altAnchorRowId,
  onAnchorHandled,
  searchMatch,
  searchQuery,
  anchor,
  onDownloadError,
  onViewImage,
  onOpenExplorer,
}) {
  const rows = useTreeRowState(index, detailed);
  // The screen the rows are laid out for (see TreeScreen): on narrow ones files leave their tags to
  // their details, and on phones a row's heading is its name until its details show.
  const narrow = useMediaQuery(NARROW_SCREEN_QUERY);
  const phone = useMediaQuery(PHONE_SCREEN_QUERY);
  /** @type {TreeScreen} */
  const screen = phone ? 'phone' : narrow ? 'narrow' : 'wide';
  // The find-in-page match in a row's tags shows all of them, so a match in a hidden tag shows.
  const revealedTagRowId = searchMatch?.matchPart === 'tags' ? searchMatch.rowId : null;
  const expandedTagIds = useMemo(
    () =>
      revealedTagRowId && !rows.expandedTagIds.has(revealedTagRowId)
        ? new Set([...rows.expandedTagIds, revealedTagRowId])
        : rows.expandedTagIds,
    [rows.expandedTagIds, revealedTagRowId],
  );
  const layout = useMeasuredRowLayout({
    index,
    visibleRowIds: rows.visibleRowIds,
    collapsedIds: rows.collapsedIds,
    detailOverrides: rows.detailOverrides,
    detailed,
    expandedTagIds,
    screen,
  });
  const navigation = useTreeNavigation({
    index,
    anchor,
    anchorRowId,
    altAnchorRowId,
    onAnchorHandled,
    searchMatch,
    setCollapsedIds: rows.setCollapsedIds,
    scrollToUnrenderedRow: (request) => scrollToMeasuredRow(layout, request),
  });
  const { viewport, refreshViewport, virtualRows, handleRowHeightChange } = useVirtualRowWindow({
    layout,
    index,
    visibleRowIds: rows.visibleRowIds,
    collapsedIds: rows.collapsedIds,
    detailOverrides: rows.detailOverrides,
    detailed,
    expandedTagIds,
    screen,
    holdingJumpRef: navigation.holdingJumpRef,
  });
  const { containerRef } = layout;
  // The widths the rows fit their tags into, from the list's TagFitProbe.
  const [tagFit, setTagFit] = useState(/** @type {TagFitMetrics | null} */ (null));

  // Highlights the find-in-page query in every rendered entry except the current match. The bars of
  // runs are not entries: what they say is not searched.
  const searchHighlightName = `search-match-all-${anchor}`;
  useEffect(() => {
    if (!searchQuery || !containerRef.current) {
      CSS.highlights?.delete(searchHighlightName);
      return;
    }
    const queryLower = searchQuery.toLowerCase();
    const currentRowId = searchMatch?.rowId ?? null;
    /** @type {Range[]} */
    const ranges = [];
    const rowElements = containerRef.current.querySelectorAll('[id^="row-"]:not(.tree-run)');
    for (const rowEl of rowElements) {
      if (currentRowId && rowEl.id === `row-${currentRowId}`) continue;
      ranges.push(...collectTextMatchRanges(rowEl, queryLower));
    }
    if (ranges.length && CSS.highlights) {
      CSS.highlights.set(searchHighlightName, new Highlight(...ranges));
    } else {
      CSS.highlights?.delete(searchHighlightName);
    }
  }, [containerRef, searchHighlightName, searchQuery, searchMatch, virtualRows]);

  const ghost = useGhostParent({
    containerRef,
    index,
    virtualRows,
    virtualLayout: layout.virtualLayout,
    visibleRowIds: rows.visibleRowIds,
    scrollY: viewport.scrollY,
  });
  const hasRows = rows.visibleRowIds.length > 0;
  const runInView = findRunInView({ index, layout: layout.virtualLayout, viewportTop: viewport.scrollY - layout.containerTop });
  // Its bar is above the screen. The page goes there first, so the list draws once, compressed and around
  // the bar: rows drawn for where the page was would move it as they are measured.
  const compressRunInView = () => {
    scrollToRowOffset(layout, /** @type {TreeRun} */ (runInView).id);
    flushSync(() => {
      rows.setCollapsedIds((current) => setSetMembership(current, /** @type {TreeRun} */ (runInView).id, true));
      refreshViewport();
    });
  };

  return (
    <CollapsibleSection
      label={label}
      title={title}
      defaultOpen
      anchor={anchor}
      actions={
        <SectionControls
          onExpandAll={rows.handleExpandAll}
          onCollapseAll={rows.handleCollapseAll}
          onOpenExplorer={onOpenExplorer}
        />
      }
    >
      {ghost.ghostParentId && typeof document !== 'undefined'
        ? createPortal(
            <GhostParentRow
              row={index.rowsById.get(ghost.ghostParentId)}
              containerLeft={containerRef.current ? containerRef.current.getBoundingClientRect().left : 0}
              onNavigate={() => {
                const targetId = /** @type {string} */ (ghost.ghostParentId);
                ghost.clearGhost();
                navigation.scrollToRow(targetId);
              }}
            />,
            document.body,
          )
        : null}
      {hasRows ? (
        <div
          className={`${listClassName}${ghost.hoveredColumnDepth >= 0 ? ' tree-column-hovered' : ''}`}
          ref={containerRef}
          style={/** @type {CSSProperties} */ ({
            height: `${virtualRows.totalHeight}px`,
            '--hovered-column-x': `calc(${ghost.hoveredColumnDepth} * var(--tree-indent-step, 1.55rem) + var(--tree-control-center, 1.125rem))`,
            '--hovered-column-bottom': ghost.columnLineBottom != null ? `${virtualRows.totalHeight - ghost.columnLineBottom}px` : '0px',
          })}
          onMouseMove={ghost.handleTreeMouseMove}
          onMouseLeave={ghost.handleTreeMouseLeave}
        >
          <TagFitProbe onMeasure={setTagFit} />
          {virtualRows.items.map(({ rowId, top, height, topLine, bottomLine, corners, trimTopGuide, trimBottomGuide }) => {
            const row = index.listedById.get(rowId);
            if (!row) {
              return null;
            }

            return (
              <VirtualTreeEntryRow
                key={row.id}
                row={row}
                collapsed={rows.collapsedIds.has(row.id)}
                detailsVisible={rows.detailOverrides.get(row.id) ?? detailed}
                tagsExpanded={rows.expandedTagIds.has(row.id)}
                tagsRevealed={row.id === revealedTagRowId}
                highlighted={row.id === navigation.highlightedRowId}
                onToggleCollapsed={rows.handleToggleCollapsed}
                onToggleDetails={rows.handleToggleDetails}
                onToggleTags={rows.handleToggleTags}
                onSetRowState={rows.handleSetRowState}
                onAnchorRow={navigation.handleAnchorRow}
                onDownloadError={onDownloadError}
                onViewImage={onViewImage}
                onHeightChange={handleRowHeightChange}
                virtualTop={top}
                virtualHeight={height}
                topLine={topLine}
                bottomLine={bottomLine}
                corners={corners}
                trimTopGuide={trimTopGuide}
                trimBottomGuide={trimBottomGuide}
                tagFit={tagFit}
                screen={screen}
              />
            );
          })}
        </div>
      ) : (
        <EmptyState message={emptyMessage} />
      )}
      {runInView ? (
        <CompressRunButton run={runInView} onCompress={compressRunInView} />
      ) : null}
      {hasRows ? <ScrollToSectionTopButton anchor={anchor} /> : null}
    </CollapsibleSection>
  );
});

export default TreeSection;
