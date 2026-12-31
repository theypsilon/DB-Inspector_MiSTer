import { useCallback, useEffect, useRef, useState } from 'react';
import { buildNodeAnchor, writeLinkAnchor } from '../../lib/urlState.js';
import { createRowFlash } from '../../lib/rowFlash.js';
import { startRowJump } from '../../lib/rowJump.js';
import { findRowsHiding } from '../../lib/treeIndex.js';
import { collectTextMatchRanges, runAfterNextPaint } from '../../lib/utils.js';

/** @import { Dispatch, SetStateAction } from 'react' */
/** @import { RowJump } from '../../lib/rowJump.js' */
/** @import { CurrentMatch, SearchMatch } from '../../lib/search.js' */
/** @import { EntryRow, RowIndex } from '../../lib/treeIndex.js' */
/** @import { UnrenderedRow } from './useVirtualTree.js' */

/**
 * Brings rows into view for URL anchors, find-in-page matches and anchor-icon clicks: expands
 * collapsed ancestors and compressed runs, scrolls to the row, and highlights the row and its matched text.
 * `scrollToUnrenderedRow` handles rows outside the rendered window, which are not in the DOM yet.
 * @param {{
 *   index: RowIndex,
 *   anchor: string,
 *   anchorRowId?: string | null,
 *   altAnchorRowId?: string | null,
 *   onAnchorHandled?: () => void,
 *   searchMatch?: CurrentMatch | null,
 *   setCollapsedIds: Dispatch<SetStateAction<Set<string>>>,
 *   scrollToUnrenderedRow: (request: UnrenderedRow) => void,
 * }} options
 */
export default function useTreeNavigation({
  index,
  anchor,
  anchorRowId: anchorRowIdProp,
  altAnchorRowId,
  onAnchorHandled,
  searchMatch,
  setCollapsedIds,
  scrollToUnrenderedRow,
}) {
  const [searchAnchorRowId, setSearchAnchorRowId] = useState(/** @type {string | null} */ (null));
  const [highlightedRowId, setHighlightedRowId] = useState(/** @type {string | null} */ (null));
  const searchMatchPartRef = useRef(/** @type {SearchMatch['matchPart']} */ ('name'));
  const searchQueryRef = useRef('');
  // The search jump's row flash; the token of the search match this section is showing; and the
  // token of the match that requested the pending jump.
  const [searchFlash] = useState(() =>
    createRowFlash({
      setTimeout: (callback, delay) => window.setTimeout(callback, delay),
      clearTimeout: (timer) => window.clearTimeout(timer),
      onChange: (rowId, flashing) =>
        setHighlightedRowId((current) => (flashing ? rowId : current === rowId ? null : current)),
    }),
  );
  const searchTokenRef = useRef(/** @type {number | null} */ (null));
  const searchAnchorTokenRef = useRef(/** @type {number | null} */ (null));
  // The jump that keeps measured heights from scrolling the page while it settles.
  const holdingJumpRef = useRef(/** @type {RowJump | null} */ (null));
  const resolvedPropAnchor = anchorRowIdProp && index.rowsById.has(anchorRowIdProp)
    ? anchorRowIdProp
    : altAnchorRowId && index.rowsById.has(altAnchorRowId)
      ? altAnchorRowId
      : anchorRowIdProp;
  const anchorRowId = resolvedPropAnchor || searchAnchorRowId;

  /**
   * @type {(rowElement: HTMLElement, row: EntryRow | undefined, matchPart: SearchMatch['matchPart'], searchTerm: string) => void}
   */
  const applyHighlightToRow = useCallback((rowElement, row, matchPart, searchTerm) => {
    if (!CSS.highlights) return;
    CSS.highlights.delete('search-match');
    if (!row) return;

    let searchRoot;
    let term;

    if (searchTerm) {
      searchRoot = rowElement;
      term = searchTerm;
    } else if (matchPart === 'path') {
      searchRoot = rowElement.querySelector('.tree-identifier-inline code') || rowElement;
      term = row.type === 'archive' ? row.archive.id : row.node?.path || '';
    } else {
      searchRoot = rowElement.querySelector('h3') || rowElement;
      term = row.type === 'archive' ? row.archive.title : row.node?.name || '';
    }

    if (!term) return;
    const ranges = collectTextMatchRanges(searchRoot, term.toLowerCase());
    if (ranges.length) {
      CSS.highlights.set('search-match', new Highlight(...ranges));
    }
  }, []);

  const endSearchFlash = useCallback(() => searchFlash.end(), [searchFlash]);

  useEffect(() => () => searchFlash.dispose(), [searchFlash]);

  // The two effects below run only when a new search match or anchor arrives, and read everything
  // else as of that render. (useEffectEvent can't express this here: React 19.2 does not refresh
  // Effect Events inside memo() components, and the tree sections are memoized.)
  useEffect(() => {
    searchTokenRef.current = searchMatch?.token ?? null;
    if (!searchMatch) {
      // Search closed or moved to another section.
      endSearchFlash();
      return;
    }
    const section = /** @type {(HTMLElement & { open?: boolean }) | null} */ (document.getElementById(`section-${anchor}`));
    if (section && !section.open) section.open = true;
    searchMatchPartRef.current = searchMatch.matchPart || 'name';
    searchQueryRef.current = searchMatch.query || '';
    searchAnchorTokenRef.current = searchMatch.token;
    setSearchAnchorRowId(searchMatch.rowId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchMatch?.token, anchor]);

  useEffect(() => {
    if (!anchorRowId || !index.rowsById.has(anchorRowId)) {
      return;
    }

    const rowsToOpen = findRowsHiding(index, anchorRowId);

    if (rowsToOpen.length) {
      setCollapsedIds((current) => {
        const next = new Set(current);
        for (const id of rowsToOpen) {
          next.delete(id);
        }
        return next;
      });
    }

    const isSearchMatch = !!searchAnchorRowId;
    if (searchAnchorRowId) {
      setSearchAnchorRowId(null);
    }
    onAnchorHandled?.();

    // A jump whose search has closed in the meantime still scrolls, but is not highlighted. The
    // check repeats when the deferred scroll lands. One that a later jump follows stops.
    const jump = startRowJump(holdingJumpRef);
    const searchToken = isSearchMatch ? searchAnchorTokenRef.current : null;
    const isCurrentSearchMatch = () => isSearchMatch && searchTokenRef.current === searchToken;

    if (isCurrentSearchMatch()) {
      // Not tied to this effect's lifetime: the effect re-runs right away when the search anchor
      // is consumed, and the flash must outlive that.
      searchFlash.start(anchorRowId);
    }

    /** @param {HTMLElement} rowElement */
    const applyRowHighlight = (rowElement) => {
      if (!isCurrentSearchMatch()) return;
      const row = index.rowsById.get(anchorRowId);
      const matchPart = searchMatchPartRef.current;
      applyHighlightToRow(rowElement, row, matchPart, searchQueryRef.current);
    };

    const scrollToAnchor = () => {
      if (jump.ended) {
        return;
      }

      const element = document.getElementById(`row-${anchorRowId}`);
      if (element) {
        const rect = element.getBoundingClientRect();
        const inViewport = rect.top >= 0 && rect.bottom <= window.innerHeight;
        if (inViewport && !jump.interrupts) {
          applyRowHighlight(element);
          jump.end();
          return;
        }
        jump.hold();
        element.scrollIntoView({ block: 'start' });
        applyRowHighlight(element);
        runAfterNextPaint(() => {
          if (!jump.ended) {
            document.getElementById(`row-${anchorRowId}`)?.scrollIntoView({ block: 'start' });
            jump.end();
          }
        }, 500);
        return;
      }

      scrollToUnrenderedRow({ rowId: anchorRowId, applyRowHighlight, jump });
    };

    runAfterNextPaint(scrollToAnchor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorRowId, index]);

  /** @type {(rowId: string, options?: { smooth?: boolean }) => void} */
  const scrollToRow = useCallback((rowId, { smooth = false } = {}) => {
    const el = document.getElementById(`row-${rowId}`);
    if (el) {
      el.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'instant' });
    }
  }, []);

  /** @type {(rowId: string) => void} */
  const handleAnchorRow = useCallback((rowId) => {
    const at = buildNodeAnchor(/** @type {EntryRow} */ (index.rowsById.get(rowId)));
    if (at) {
      writeLinkAnchor(at);
    }

    setHighlightedRowId(rowId);
    scrollToRow(rowId, { smooth: true });
    window.setTimeout(() => setHighlightedRowId(null), 3000);
  }, [index.rowsById, scrollToRow]);

  return {
    highlightedRowId,
    holdingJumpRef,
    scrollToRow,
    handleAnchorRow,
  };
}
